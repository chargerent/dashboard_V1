/* eslint-env node */
const test = require('node:test');
const assert = require('node:assert/strict');
const {FakeDb: BaseDb} = require('./testsupport/ctf7FakeDb');
class FakeDb extends BaseDb {
  collection(name) { const base = super.collection(name), original = base.where;
    base.where = (field, operator, value) => { if (operator !== '<=') return original(field, operator, value);
      let count = Infinity; return {limit(n) {count = n; return this;}, get: async () => {
        const docs = [...this.rows.keys()].filter(key => key.startsWith(name + '/') && this.rows.get(key)[field] <= value)
          .slice(0, count).map(key => this.snapshot({path: key, id: key.split('/')[1]})); return {docs}; }}; }; return base; }
}
const {createLocalStationBackend, OWNER, verifyPayment} = require('./localStationBackend');
const {prepareExport} = require('./amazonRentalExport');
const {physicalVendProven} = require('./rentalReceipt');
const {createReceiptService} = require('./rentalReceipt');
test('QR-only settings cannot fall through to free Button checkout and Button cannot be combined', async () => {
  const f = fixture();
  f.kiosk.pricing = {...f.kiosk.pricing, checkoutMethods: ['qr'], cardCheckout: false, qrCheckout: true, offline: false};
  await assert.rejects(f.service.configuration(f.installation, f.kiosk), /QR-only checkout/);
  f.kiosk.pricing.checkoutMethods = ['button', 'card'];
  await assert.rejects(f.service.configuration(f.installation, f.kiosk), /configuration needs review/);
});
test('RFID requires its reader integration and cannot fall through to a free release', async () => {
  const f = fixture();
  f.kiosk.pricing = {...f.kiosk.pricing, checkoutMethods: ['rfid'], rfidCheckout: true, cardCheckout: false, offline: false, uids: ['0000ABCD']};
  await assert.rejects(f.service.configuration(f.installation, f.kiosk), /RFID checkout requires/);
  assert.equal(f.calls.length, 0);
});
test('an explicitly selected Button ignores retained inactive Event Comp pricing and uses free checkout', async () => {
  const f = fixture();
  f.kiosk.pricing = {...f.kiosk.pricing, text: 'EVENT - COMP', checkoutMethods: ['button'], offline: true, cardCheckout: false};
  const config = await f.service.configuration(f.installation, f.kiosk);
  assert.equal(config.pricing.offline, true); assert.equal(config.pricing.checkoutMethod, 'offline'); assert.equal(config.pricing.paymentMode, 'offline');
});
test('Besiter and Lita free Button rentals keep their cabinet topology, durable return time and zero payment', async () => {
  const cabinets = [
    ...[2,3,6,10,12].map(boards => ({vendor:'besiter',boards,slots:4})),
    ...[12,18].map(slots => ({vendor:'lita',boards:1,slots})),
  ];
  for (const {vendor,boards,slots} of cabinets) {
    const f = fixture();
    f.installation.hardwareVendor = vendor;
    f.kiosk.hardware = {...f.kiosk.hardware,vendor,boardCount:boards,slotsPerBoard:slots};
    f.kiosk.modules[0].slots = Array.from({length:boards*slots},(_,i)=>({position:i+1}));
    f.kiosk.pricing = {...f.kiosk.pricing,checkoutMethods:['button'],offline:true,cardCheckout:false,touch:true};
    const config = await f.service.configuration(f.installation,f.kiosk);
    assert.equal(config.hardware.vendor,vendor);
    assert.equal(config.hardware.boardCount,boards); assert.equal(config.hardware.slotsPerBoard,slots);
    assert.deepEqual(config.checkoutMethods,['offline']);
    assert.equal(config.pricing.paymentAmountCents,0); assert.equal(config.pricing.paymentMode,'offline');
    const chargerId = vendor==='besiter' ? '12345678' : 'LITA_FREE_18';
    const rental = await f.event({vendor,board:boards,slot:slots,chargerId,paymentMode:'offline',paymentIntentId:null,
      attempts:[{status:'succeeded',board:boards,slot:slots,chargerId,requestId:'free-button-motor'}]});
    await f.service.ingest(f.installation,f.kiosk,rental);
    f.advance(15*60*1000);
    const physicalTime = new Date(f.clock()).toISOString();
    f.advance(25*60*60*1000);
    const returned = {eventId:'free-button-return',type:'return',stationId:f.installation.stationId,
      provisionId:f.installation.provisionId,vendor,chargerId,board:boards,slot:slots,occurredAt:physicalTime};
    await f.service.ingest(f.installation,f.kiosk,returned);
    await f.service.ingest(f.installation,f.kiosk,returned);
    await f.service.tick(); await f.service.tick();
    const records = [...f.db.rows.entries()].filter(([key])=>key.startsWith('rentals/'));
    assert.equal(records.length,1);
    const saved = records[0][1];
    assert.equal(saved.paymentMode,'offline'); assert.equal(saved.returnTime,physicalTime);
    assert.equal(saved.returnSlotid,boards*slots);
    assert.equal(saved.localSettlement.state,'completed'); assert.equal(saved.totalCharged,0);
    assert.deepEqual(f.calls,[]);
  }
});
function fixture(option = 'FULLPRICE', scope = {}) {
  const db = new FakeDb(), calls = [], annotations = [], intents = new Map(), refunds = new Map();
  let clock = Date.parse('2026-10-11T10:00:00Z');
  const installation = {id: 'a'.repeat(64), active: true, stationId: 'US8001', provisionId: 'id-test', moduleId: '1',
    stripeMode: 'test', stripeAccountCountry: 'US', stripeLocationId: 'tml_test', billingOwner: OWNER, checkoutExecution: 'local', hardwareVendor: 'lita'};
  const kiosk = {stationid: 'US8001', hardware: {vendor: 'lita', checkoutExecution: 'local', billingOwner: OWNER,
    gateway: 'STRIPE', gatewayoptions: option, slotsPerBoard: 2, boardCount: 1},
    pricing: {text: 'PURCHASE - SIMPLE DAILY', currency: 'US', initialperiod: 24, overdue: 7,
      authamount: 2, dailyprice: 2, buyprice: 30, rate: [{time: 1440, price: 2}], taxrate: 0},
    modules: [{id: '1', slots: [{position: 1}, {position: 2}]}]};
  db.rows.set('kiosks/id-test', kiosk);
  const stripe = {accounts: {retrieve: async () => ({id: 'acct_test'})}, paymentIntents: {
    retrieve: async pi => structuredClone(intents.get(pi)),
    update: async (pi, args) => { annotations.push(['intent', pi, args]); Object.assign(intents.get(pi), args); return structuredClone(intents.get(pi)); },
    capture: async (pi, args, key) => { calls.push(['capture', pi, args, key]); const p = intents.get(pi); p.status = 'succeeded'; p.amount_received = args.amount_to_capture; p.amount_capturable = 0;
      Object.assign(p.latest_charge, {captured: true, paid: true, amount_captured: args.amount_to_capture}); return structuredClone(p); },
    cancel: async (pi, args, key) => { calls.push(['cancel', pi, args, key]); intents.get(pi).status = 'canceled'; intents.get(pi).amount_capturable = 0; return structuredClone(intents.get(pi)); },
    create: async (args, key) => { calls.push(['overage', args, key]); const intent = {id: 'pi_final', status: 'succeeded', ...args, livemode: false,
      capture_method: 'automatic', amount_received: args.amount, amount_capturable: 0,
      latest_charge: {id: 'ch_final', payment_intent: 'pi_final', currency: args.currency, amount: args.amount, amount_captured: args.amount, amount_refunded: 0, captured: true, paid: true}};
      intents.set(intent.id, intent); return intent; },
    search: async () => ({data: [...intents.values()]}),
    list: async args => ({data: [...intents.values()].filter(pi => pi.id && pi.created >= args.created.gte && pi.created <= args.created.lte), has_more: false}),
  }, charges: {update: async (chargeId, args) => {
    annotations.push(['charge', chargeId, args]);
    const intent = [...intents.values()].find(pi => pi.latest_charge?.id === chargeId);
    if (intent) Object.assign(intent.latest_charge, args);
    return {id: chargeId, ...args};
  }}, refunds: {create: async (...args) => { calls.push(['refund', ...args]); const key = args[1]?.idempotencyKey;
    if (refunds.has(key)) return refunds.get(key);
    const p = intents.get(args[0].payment_intent), amount = args[0].amount ?? p.amount_received;
    const refund = {id: `re_refund${refunds.size}`, status: 'succeeded', payment_intent: p.id, charge: p.latest_charge.id, amount, currency: p.currency};
    p.latest_charge.amount_refunded += amount; refunds.set(key, refund); return refund; },
    list: async args => ({data: [...refunds.values()].filter(r => r.payment_intent === args.payment_intent), has_more: false})},
    customers: {create: async () => ({id: 'cus_saved'})}, paymentMethods: {retrieve: async () => ({customer: null}), attach: async () => {}},
    terminal: {connectionTokens: {create: async () => ({secret: 'pst_test'})}, locations: {retrieve: async () => ({id: 'tml_test', address: {country: 'US'}, livemode: false, configuration_overrides: 'tmc_test'})}, configurations: {retrieve: async () => ({id: 'tmc_test', livemode: false, offline: {enabled: true}})}}};
  const service = createLocalStationBackend({db, getStripeClient: () => stripe, now: () => clock, ...scope});
  async function event(overrides = {}) {
    const configuration = await service.configuration(installation, kiosk);
    const result = {eventId: 'rental-event-001', transactionId: 'transaction-001', type: 'rental', stationId: 'US8001', provisionId: 'id-test', vendor: 'lita',
      paymentIntentId: 'pi_paid', pricingVersion: configuration.pricingVersion, chargerId: 'LC001AB', board: 1, slot: 1,
      moduleId: '1', occurredAt: new Date(clock).toISOString(), proof: 'correlated_ack_and_absence', attempts: [{status: 'succeeded'}], ...overrides};
    const manual = configuration.pricing.gatewayOption === 'FULLPRICE', amount = configuration.pricing.paymentAmountCents;
    intents.set(result.paymentIntentId, {id: result.paymentIntentId, created: Math.floor(clock / 1000), amount, currency: 'usd', livemode: false,
      capture_method: manual ? 'manual' : 'automatic', status: manual ? 'requires_capture' : 'succeeded',
      amount_received: manual ? 0 : amount, amount_capturable: manual ? amount : 0,
      latest_charge: {id: 'ch_paid', payment_intent: result.paymentIntentId, currency: 'usd', amount, amount_captured: manual ? 0 : amount, amount_refunded: 0, captured: !manual, paid: true,
        payment_method_details: {card_present: {generated_card: 'pm_saved', last4: '4242', brand: 'visa'}}},
      metadata: {chargerent_local_transaction: result.transactionId, chargerent_station_id: 'US8001', chargerent_provision_id: 'id-test', chargerent_pricing_version: result.pricingVersion}});
    return result;
  }
  return {db, service, installation, kiosk, stripe, intents, calls, annotations, event, advance: ms => { clock += ms; }, clock: () => clock};
}
test('kiosk slot locks use the dashboard address and do not replay over a later unlock', async () => {
  const f = fixture();
  f.kiosk.online = true;
  f.kiosk.hardware.boardCount = 2;
  f.kiosk.modules[0].slots = [1, 2, 3, 4].map(position => ({position, present: true, batteryLevel: 90, lock: false}));
  const request = {requestId: 'slot-lock-unique-01', board: 2, slot: 1, locked: true};
  const locked = await f.service.setSlotLock(f.installation, request);
  assert.equal(locked.slotPolicy.find(x => x.board === 2 && x.slot === 1).locked, true);
  const saved = f.db.rows.get('kiosks/id-test');
  assert.equal(saved.modules[0].slots[2].lock, true);
  assert.equal(saved.modules[0].slots[2].locked, true);
  assert.equal(saved.modules[0].slots[0].lock, false);
  assert.equal(saved.count, 3);
  saved.modules[0].slots[2].lock = false; // Dashboard owns the canonical flag.
  const config = await f.service.configuration(f.installation, saved);
  assert.equal(config.slotPolicy.find(x => x.board === 2 && x.slot === 1).locked, false);
  assert.equal((await f.service.setSlotLock(f.installation, request)).locked, false);
  await assert.rejects(f.service.setSlotLock(f.installation, {...request, slot: 2}), /identity was reused/);
  await assert.rejects(f.service.setSlotLock(f.installation, {...request, requestId: 'invalid-coordinate', board: 3}), /outside this cabinet/);
  saved.modules[0].slots[2].quarantined = true;
  await assert.rejects(f.service.setSlotLock(f.installation, {...request, requestId: 'quarantine-test', locked: false}), /quarantine/);
});
test('phone-verified dispense retains a rental, applies the client delay and sends one return receipt', async () => {
  const sent = [];
  const f = fixture('FULLPRICE', {phoneVerify: {send: async () => ({sid: `VE${'a'.repeat(32)}`}), check: async () => ({status: 'approved'})},
    sendRentalSms: async message => { sent.push(message); return {sid: `SM${sent.length}`, status: 'delivered'}; },
    receiptService: {link: ({rentalId}) => ({transactionId: rentalId, receiptUrl: `https://receipt.example/receipt/${rentalId}?key=signed`})}});
  f.kiosk.pricing.phoneCheckout = true; f.kiosk.pricing.cardCheckout = false; f.kiosk.info = {client: 'CLIENT_A'};
  f.db.rows.set('clientRentalMessaging/CLIENT_A', {phoneReminderMinutes: 45});
  const configuration = await f.service.configuration(f.installation, f.kiosk);
  assert.equal(configuration.pricing.phoneVerificationRequired, true); assert.equal(configuration.pricing.phoneReminderMinutes, 45);
  const e = await f.event({paymentMode: 'offline', paymentIntentId: null});
  await assert.rejects(f.service.ingest(f.installation, f.kiosk, e), /verification session/);
  const session = await f.service.phoneCheckout.send(f.installation, f.kiosk, {phone: '+12025550100', smsConsent: true, requestId: 'phone-request-001', pricingVersion: e.pricingVersion});
  await f.service.phoneCheckout.check(f.installation, f.kiosk, {...session, code: '123456'});
  await f.service.phoneCheckout.authorize(f.installation, f.kiosk, {...session, transactionId: e.transactionId, pricingVersion: e.pricingVersion});
  e.phoneVerificationId = session.sessionId; e.guestPhone = '+12025550109'; // Client-supplied contact is never authoritative.
  await f.service.ingest(f.installation, f.kiosk, e); await f.service.ingest(f.installation, f.kiosk, e);
  const verifyNext = async requestId => {
    const next = await f.service.phoneCheckout.send(f.installation, f.kiosk, {phone: '+1 (202) 555-0100', smsConsent: true, requestId, pricingVersion: e.pricingVersion});
    await f.service.phoneCheckout.check(f.installation, f.kiosk, {...next, code: '123456'});
    return {...next, pricingVersion: e.pricingVersion, transactionId: `transaction-${requestId}`};
  };
  const blocked = await verifyNext('phone-request-002');
  await assert.rejects(f.service.phoneCheckout.authorize(f.installation, f.kiosk, blocked), {code: 'phone-outstanding'});
  const r = [...f.db.rows.entries()].find(([key]) => key.startsWith('rentals/'))[1];
  assert.equal(r.checkoutMethod, 'phone'); assert.equal(r.guestPhoneMasked, '•••• 0100'); assert.equal(r.gateway, 'NONE');
  assert.equal(r.guestPhone, '+12025550100'); assert.equal(r.card_last4, '');
  assert.equal(r.localTransactionId, e.transactionId); assert.match(r.transactionid, /^free_[a-f0-9]{64}$/);
  assert.deepEqual(f.calls, []);
  f.advance(44 * 60000); await f.service.tick(); assert.equal(sent.length, 0);
  f.advance(60000); await f.service.tick(); assert.equal(sent.length, 1); assert.match(sent[0].body, /return your charger/);
  const back = returnEvent(f, e); await f.service.ingest(f.installation, f.kiosk, back); await f.service.tick(); await f.service.tick();
  assert.equal(sent.length, 2); assert.match(sent[1].body, /was returned/); assert.match(sent[1].body, /key=signed/);
  assert.equal([...f.db.rows.entries()].find(([key]) => key.startsWith('rentals/'))[1].status, 'returned');
  const next = await verifyNext('phone-request-003');
  await f.service.phoneCheckout.authorize(f.installation, f.kiosk, next);
  await f.service.ingest(f.installation, f.kiosk, {...back, eventId: 'duplicate-phone-return'}); await f.service.tick();
  const third = await verifyNext('phone-request-004');
  await assert.rejects(f.service.phoneCheckout.authorize(f.installation, f.kiosk, third), {code: 'phone-outstanding'});
});
test('an uncertain phone dispense holds the number until a delayed exact physical inspection resolves it', async () => {
  const f = fixture('FULLPRICE', {phoneVerify: {send: async () => ({sid: `VE${'a'.repeat(32)}`}), check: async () => ({status: 'approved'})}});
  f.kiosk.pricing.phoneCheckout = true; f.kiosk.pricing.cardCheckout = false;
  const e = await f.event({paymentMode: 'offline', paymentIntentId: null, type: 'uncertain', proof: 'uncertain', attempts: [{status: 'uncertain', requestId: 'motor-request-001'}]});
  const verify = async requestId => {
    const session = await f.service.phoneCheckout.send(f.installation, f.kiosk, {phone: '+12025550100', smsConsent: true, requestId, pricingVersion: e.pricingVersion});
    await f.service.phoneCheckout.check(f.installation, f.kiosk, {...session, code: '123456'});
    return {...session, transactionId: e.transactionId, pricingVersion: e.pricingVersion};
  };
  const first = await verify('phone-request-001');
  await f.service.phoneCheckout.authorize(f.installation, f.kiosk, first); e.phoneVerificationId = first.sessionId;
  await f.service.ingest(f.installation, f.kiosk, e);
  f.advance(86400000);
  const next = {...await verify('phone-request-002'), transactionId: 'transaction-002'};
  await assert.rejects(f.service.phoneCheckout.authorize(f.installation, f.kiosk, next), {code: 'phone-outstanding'});
  const inspection = {...e, type: 'failed', proof: 'failed', occurredAt: new Date(f.clock()).toISOString(),
    eventId: 'inspection-phone-001', resolvesEventId: e.eventId, physicallyVerified: true,
    attempts: [{status: 'not_dispensed', requestId: 'motor-request-001', confirmationSource: 'physical_inspection'}]};
  await assert.rejects(f.service.ingest(f.installation, f.kiosk, {...inspection, resolvesEventId: 'unrelated-event-001'}), /exact uncertain/);
  await f.service.ingest(f.installation, f.kiosk, inspection);
  assert.equal([...f.db.rows.entries()].find(([key]) => key.startsWith('phoneCheckoutBorrows/'))[1].state, 'released');
  await f.service.phoneCheckout.authorize(f.installation, f.kiosk, next);
});
test('a correlated failed phone dispense releases the number without creating a rental', async () => {
  const f = fixture('FULLPRICE', {phoneVerify: {send: async () => ({sid: `VE${'a'.repeat(32)}`}), check: async () => ({status: 'approved'})}});
  f.kiosk.pricing.phoneCheckout = true; f.kiosk.pricing.cardCheckout = false;
  const e = await f.event({paymentMode: 'offline', paymentIntentId: null, type: 'failed', proof: 'failed', attempts: [{status: 'failed', requestId: 'motor-request-001'}]});
  const verify = async (requestId, transactionId) => {
    const session = await f.service.phoneCheckout.send(f.installation, f.kiosk, {phone: '+12025550100', smsConsent: true, requestId, pricingVersion: e.pricingVersion});
    await f.service.phoneCheckout.check(f.installation, f.kiosk, {...session, code: '123456'});
    await f.service.phoneCheckout.authorize(f.installation, f.kiosk, {...session, transactionId, pricingVersion: e.pricingVersion});
    return session;
  };
  e.phoneVerificationId = (await verify('phone-request-001', e.transactionId)).sessionId;
  await f.service.ingest(f.installation, f.kiosk, e);
  assert.equal([...f.db.rows.keys()].some(key => key.startsWith('rentals/')), false);
  assert.equal([...f.db.rows.entries()].find(([key]) => key.startsWith('phoneCheckoutBorrows/'))[1].releaseReason, 'confirmed_no_dispense');
  await verify('phone-request-002', 'transaction-002');
});
test('a later proven re-rental closes the old phone rental and releases only its phone claim', async () => {
  const f = fixture('FULLPRICE', {phoneVerify: {send: async () => ({sid: `VE${'a'.repeat(32)}`}), check: async () => ({status: 'approved'})}});
  f.kiosk.pricing.phoneCheckout = true; f.kiosk.pricing.cardCheckout = false;
  const checkout = async (suffix, phone) => {
    const e = await f.event({eventId: `rental-event-${suffix}`, transactionId: `transaction-${suffix}`, paymentMode: 'offline', paymentIntentId: null});
    const session = await f.service.phoneCheckout.send(f.installation, f.kiosk, {phone, smsConsent: true, requestId: `phone-request-${suffix}`, pricingVersion: e.pricingVersion});
    await f.service.phoneCheckout.check(f.installation, f.kiosk, {...session, code: '123456'});
    await f.service.phoneCheckout.authorize(f.installation, f.kiosk, {...session, transactionId: e.transactionId, pricingVersion: e.pricingVersion});
    e.phoneVerificationId = session.sessionId;
    await f.service.ingest(f.installation, f.kiosk, e);
  };
  await checkout('001', '+12025550100'); f.advance(3600000); await checkout('002', '+12025550101');
  await f.service.tick();
  const claims = [...f.db.rows.entries()].filter(([key]) => key.startsWith('phoneCheckoutBorrows/')).map(([, value]) => value);
  assert.equal(claims.find(c => c.transactionId === 'transaction-001').state, 'released');
  assert.equal(claims.find(c => c.transactionId === 'transaction-001').releaseReason, 'next_confirmed_rental');
  assert.equal(claims.find(c => c.transactionId === 'transaction-002').state, 'active');
});
test('old apps cannot load phone mode and authenticated routes cannot be called without a station token', async () => {
  const f = fixture(); f.kiosk.pricing.phoneCheckout = true;
  const token = 't'.repeat(48), {tokenHash} = require('./kioskTerminal');
  f.db.rows.set(`kioskInstallations/${tokenHash(token)}`, {...f.installation, slotNumbers: [1, 2]});
  const request = {method: 'GET', path: '/v1/config', headers: {authorization: `Bearer ${token}`, 'x-chargerent-station': f.installation.stationId}};
  await assert.rejects(f.service.handle(request), /Update the kiosk app/);
  await assert.rejects(f.service.handle({...request, headers: {...request.headers, 'x-chargerent-phone-checkout': '1'}}), /Update the kiosk app/);
  const result = await f.service.handle({...request, headers: {...request.headers, 'x-chargerent-phone-checkout': '2'}});
  assert.deepEqual(result.checkoutMethods, ['card', 'phone']);
  assert.equal(result.phoneOffer.pricing.phoneVerificationRequired, true);
  await assert.rejects(f.service.handle({method: 'POST', path: '/v1/phone/send', headers: {}, body: {}}), /installation token/);
});
test('one kiosk offers card and phone with independent payment and verification requirements', async () => {
  const f = fixture('FULLPRICE', {phoneVerify: {send: async () => ({sid: `VE${'a'.repeat(32)}`}), check: async () => ({status: 'approved'})}});
  f.kiosk.pricing.phoneCheckout = true;
  const configuration = await f.service.configuration(f.installation, f.kiosk);
  assert.deepEqual(configuration.checkoutMethods, ['card', 'phone']);
  assert.equal(configuration.pricing.paymentMode, 'paid');
  assert.equal(configuration.phoneOffer.pricing.paymentMode, 'offline');
  assert.notEqual(configuration.pricingVersion, configuration.phoneOffer.pricingVersion);
  const card = await f.event(); await f.service.ingest(f.installation, f.kiosk, card);
  assert.equal(f.db.rows.get('rentals/pi_paid').checkoutMethod, 'card');
  assert.equal(f.db.rows.get('rentals/pi_paid').phoneVerificationId, undefined);
  await assert.rejects(f.service.ingest(f.installation, f.kiosk, {...card, eventId: 'bypass-event-001', transactionId: 'bypass-transaction', paymentIntentId: null, paymentMode: 'offline'}), /requires payment/);
  const phone = {...card, eventId: 'phone-rental-001', transactionId: 'phone-transaction', paymentIntentId: null,
    paymentMode: 'offline', pricingVersion: configuration.phoneOffer.pricingVersion};
  await assert.rejects(f.service.ingest(f.installation, f.kiosk, phone), /verification session/);
  const session = await f.service.phoneCheckout.send(f.installation, f.kiosk, {phone: '+12025550100', smsConsent: true, requestId: 'phone-choice-001', pricingVersion: phone.pricingVersion});
  await f.service.phoneCheckout.check(f.installation, f.kiosk, {...session, code: '123456'});
  await f.service.phoneCheckout.authorize(f.installation, f.kiosk, {...session, transactionId: phone.transactionId, pricingVersion: phone.pricingVersion});
  phone.phoneVerificationId = session.sessionId;
  await f.service.ingest(f.installation, f.kiosk, phone);
  const rental = [...f.db.rows.entries()].find(([key, r]) => key.startsWith('rentals/') && r.checkoutMethod === 'phone')[1];
  assert.equal(rental.paymentIntentId, null); assert.equal(rental.guestPhoneMasked, '•••• 0100');
  assert.deepEqual(f.calls, []);
});
test('successful local rental writes the existing rental schema without creating or dispatching payment', async () => {
  const f = fixture(), event = await f.event();
  const ack = await f.service.ingest(f.installation, f.kiosk, event);
  assert.equal(ack.ack, event.eventId); assert.deepEqual(f.calls, []);
  const rental = f.db.rows.get('rentals/pi_paid');
  assert.equal(rental.chargerid, 'LC001AB'); assert.equal(rental.billingOwner, OWNER);
  assert.equal(rental.status, 'rented'); assert.equal(physicalVendProven(rental), true);
  assert.equal(prepareExport({rental, rentalId: 'pi_paid', config: {enabled: true, stationIds: ['US8001']}}), null);
});
test('two correlated post-dispatch absence observations complete one paid rental without a success ACK', async () => {
  const f = fixture(); f.kiosk.hardware.vendor = 'besiter'; f.installation.hardwareVendor = 'besiter';
  f.kiosk.hardware.slotsPerBoard = 4; f.kiosk.modules[0].slots = [1,2,3,4].map(position => ({position}));
  const e = await f.event({vendor: 'besiter', proof: 'correlated_inventory_absence'});
  e.attempts = [{board: 1, slot: 2, chargerId: 'FAILED-CHARGER', status: 'failed'},
    {board: 1, slot: 1, chargerId: e.chargerId, status: 'succeeded', requestId: 'motor-request-002',
      confirmationSource: 'correlated_inventory_absence', inventoryEvidence: {
        requestId: 'motor-request-002', board: 1, slot: 1, chargerId: e.chargerId, observations: 2,
        dispatchAt: f.clock() - 7000, firstObservedAt: f.clock() - 1000, lastObservedAt: f.clock() - 100,
      }}];
  await f.service.ingest(f.installation, f.kiosk, e);
  await f.service.ingest(f.installation, f.kiosk, e);
  assert.equal(f.db.rows.get('rentals/pi_paid').vendConfirmationSource, 'local_correlated_inventory_absence');
  assert.equal(physicalVendProven(f.db.rows.get('rentals/pi_paid')), true);
  assert.equal([...f.db.rows.keys()].filter(key => key.startsWith('rentals/')).length, 1);
  assert.deepEqual(f.calls, []);
});
test('inventory-only proof rejects stale single mismatched and contradictory evidence', async () => {
  for (const change of [p => {p.observations = 1;}, p => {p.requestId = 'other-request';},
    p => {p.slot = 2;}, p => {p.firstObservedAt = p.dispatchAt;},
    p => {p.lastObservedAt = p.firstObservedAt;}, p => {p.chargerId = 'OTHER';}]) {
    const f = fixture(); f.kiosk.hardware.vendor = 'besiter'; f.installation.hardwareVendor = 'besiter';
    f.kiosk.hardware.slotsPerBoard = 4; f.kiosk.modules[0].slots = [1,2,3,4].map(position => ({position}));
    const e = await f.event({vendor: 'besiter', proof: 'correlated_inventory_absence'});
    const proof = {requestId: 'motor-request-001', board: 1, slot: 1, chargerId: e.chargerId, observations: 2,
      dispatchAt: f.clock() - 7000, firstObservedAt: f.clock() - 1000, lastObservedAt: f.clock() - 100};
    change(proof); e.attempts = [{board: 1, slot: 1, chargerId: e.chargerId, status: 'succeeded',
      requestId: 'motor-request-001', confirmationSource: e.proof, inventoryEvidence: proof}];
    await assert.rejects(f.service.ingest(f.installation, f.kiosk, e), /correlated release and fresh inventory proof/);
    assert.equal(f.db.rows.has('rentals/pi_paid'), false); assert.deepEqual(f.calls, []);
  }
});
test('physical non-dispense inspection preserves original uncertainty and completes the exact canceled payment', async () => {
  const f = fixture(), e = await f.event({type: 'uncertain', attempts: [{status: 'uncertain', requestId: 'motor-request-001'}]});
  await f.service.ingest(f.installation, f.kiosk, e);
  f.intents.get(e.paymentIntentId).status = 'canceled'; f.intents.get(e.paymentIntentId).amount_capturable = 0;
  const inspected = {...e, eventId: 'inspection-event-001', type: 'failed', proof: 'failed', physicallyVerified: true,
    resolvesEventId: e.eventId, attempts: [{status: 'not_dispensed', observedStatus: 'uncertain', requestId: 'motor-request-001', confirmationSource: 'physical_inspection'},
      {status: 'not_dispensed', source: 'physical_inspection'}]};
  await f.service.ingest(f.installation, f.kiosk, inspected); await f.service.tick();
  const status = await f.service.failedCheckoutStatus(f.installation, inspected.eventId);
  assert.equal(status.money, 'voided'); assert.equal(status.paymentIntentId, e.paymentIntentId);
  assert.deepEqual(f.calls, []); assert.equal(f.db.rows.has('rentals/pi_paid'), false);
  const original = [...f.db.rows.values()].find(row => row.event?.eventId === e.eventId);
  assert.equal(original.event.type, 'uncertain'); assert.equal(original.event.attempts[0].status, 'uncertain');
});
test('a leased reference stays identical on Stripe, the rental, receipt and settlement and is never reassigned', async () => {
  const f = fixture();const block = await f.service.references.allocateBlock(f.installation, 'reference-allocation-0001');
  const e = await f.event({customerReference: `R${String(block.start).padStart(7,'0')}`, referenceLeaseId: block.leaseId});
  f.intents.get(e.paymentIntentId).statement_descriptor_suffix = e.customerReference;
  await f.service.ingest(f.installation, f.kiosk, e);
  const rental = f.db.rows.get('rentals/pi_paid');assert.equal(rental.customerReference, e.customerReference);
  assert.equal(f.intents.get(e.paymentIntentId).description, `Chargerent US8001 rental - Ref ${e.customerReference}`);
  assert.equal(require('./rentalReceipt').projectReceipt({rental, rentalId:'pi_paid'}).customerReference, e.customerReference);
  await f.service.ingest(f.installation, f.kiosk, e);
  await assert.rejects(f.service.references.claim(f.installation, {...e,transactionId:'different-transaction'}), /already belongs/);
  f.advance(60000);await f.service.ingest(f.installation, f.kiosk, returnEvent(f,e));await f.service.tick();await f.service.tick();
  assert.equal(f.calls.find(c=>c[0]==='capture')[2].statement_descriptor_suffix,e.customerReference);
});
test('a mismatched Stripe statement reference cannot silently attach to a different rental', async () => {
  const f=fixture();const block=await f.service.references.allocateBlock(f.installation,'reference-allocation-0002');
  const e=await f.event({customerReference:`R${String(block.start).padStart(7,'0')}`,referenceLeaseId:block.leaseId});
  f.intents.get(e.paymentIntentId).statement_descriptor_suffix='R9999999';
  await assert.rejects(f.service.ingest(f.installation,f.kiosk,e),/does not match/);
  assert.equal(f.db.rows.has('rentals/pi_paid'),false);assert.deepEqual(f.calls,[]);
  await assert.rejects(f.service.handle({method:'POST',path:'/v1/reference-block',headers:{},body:{requestId:'reference-unauthorized'}}),/installation token/);
});
test('new rental descriptions, capture and receipt use the existing local transaction ID without another stored reference', async () => {
  const f = fixture(), transactionId = '798ea2ba-ef05-4ab6-83bc-a17b2c3d4e5f';
  const e = await f.event({transactionId});
  const metadata = structuredClone(f.intents.get(e.paymentIntentId).metadata);
  await f.service.ingest(f.installation, f.kiosk, e);
  const description = 'Chargerent US8001 rental - Ref 7B2C3D4E5F';
  assert.equal(f.intents.get(e.paymentIntentId).description, description);
  assert.equal(f.intents.get(e.paymentIntentId).latest_charge.description, description);
  assert.deepEqual(f.intents.get(e.paymentIntentId).metadata, metadata);
  const r = f.db.rows.get('rentals/pi_paid');
  assert.equal(r.transactionid, 'pi_paid'); assert.equal(r.localTransactionId, transactionId);
  assert.equal(Object.hasOwn(r, 'reference'), false); assert.equal(Object.hasOwn(r, 'supportReference'), false);
  const {projectReceipt} = require('./rentalReceipt');
  const receipt = projectReceipt({rental: r, rentalId: 'pi_paid'});
  assert.equal(receipt.transactionId, 'pi_paid'); assert.equal(receipt.localTransactionId, transactionId);
  f.advance(60000); await f.service.ingest(f.installation, f.kiosk, returnEvent(f, e));
  await f.service.tick(); await f.service.tick();
  assert.deepEqual(f.calls.map(c => c[0]), ['capture']);
  assert.equal(f.calls[0][2].statement_descriptor_suffix, '7B2C3D4E5F');
});
test('description retry cannot duplicate a rental or change the card payment after a lost Charge update', async () => {
  const f = fixture(), e = await f.event();
  const update = f.stripe.charges.update; let fail = true;
  f.stripe.charges.update = async (...args) => {
    const charge = await update(...args); if (fail) { fail = false; throw new Error('response lost'); } return charge;
  };
  await assert.rejects(f.service.ingest(f.installation, f.kiosk, e), /response lost/);
  await f.service.ingest(f.installation, f.kiosk, e); await f.service.ingest(f.installation, f.kiosk, e);
  assert.equal([...f.db.rows.keys()].filter(k => k.startsWith('rentals/')).length, 1);
  assert.deepEqual(f.calls, []); assert.equal(f.intents.get(e.paymentIntentId).status, 'requires_capture');
});
test('legacy in-flight billing keeps its previous Stripe idempotent request parameters', async () => {
  for (const option of ['FULLPRICE', 'INITIALPRICE']) {
    const f = fixture(option), e = await f.event(); await f.service.ingest(f.installation, f.kiosk, e);
    // A pre-upgrade rental has no reference in its original Stripe description.
    delete f.intents.get(e.paymentIntentId).description;
    if (option === 'FULLPRICE') {
      f.advance(60000); await f.service.ingest(f.installation, f.kiosk, returnEvent(f, e));
      await f.service.tick();
      assert.deepEqual(f.calls[0][2], {amount_to_capture:200});
    } else {
      f.advance(8 * 86400000); await f.service.tick();
      assert.equal(f.calls[0][0], 'overage');
      assert.equal(Object.hasOwn(f.calls[0][1], 'description'), false);
      assert.equal(Object.hasOwn(f.calls[0][1], 'statement_descriptor_suffix'), false);
    }
  }
});
function eventSimpleFixture() {
  const f = fixture('INITIALPRICE');
  Object.assign(f.kiosk.pricing, {text: 'EVENT - SIMPLE', authamount: 1, dailyprice: 55, buyprice: 55, overdue: 1,
    rate: [{time: 1440, price: 0}]});
  return f;
}
function returnEvent(f, e) {
  return {eventId: 'event-simple-return', type: 'return', stationId: e.stationId, provisionId: e.provisionId, vendor: e.vendor,
    occurredAt: new Date(f.clock()).toISOString(), chargerId: e.chargerId, rentalTransactionId: e.transactionId, board: 1, slot: 2};
}
test('Event Simple initial amount is a manual $1 authorization with the existing native payment contract', async () => {
  const f = eventSimpleFixture(), config = await f.service.configuration(f.installation, f.kiosk);
  assert.equal(f.kiosk.hardware.gatewayoptions, 'INITIALPRICE');
  assert.equal(config.pricing.configuredGatewayOption, 'INITIALPRICE');
  assert.equal(config.pricing.gatewayOption, 'FULLPRICE');
  assert.equal(config.pricing.initialAuthorizationOnly, true);
  assert.equal(config.pricing.paymentAmountCents, 100); assert.equal(config.pricing.depositAmountCents, 100);
  assert.match(config.pricing.paymentTerms[0], /\$1\.00 temporary card authorization/);
  const e = await f.event(); await f.service.ingest(f.installation, f.kiosk, e);
  const r = f.db.rows.get('rentals/pi_paid');
  assert.equal(r.status, 'rented'); assert.equal(r.paymentResolution, 'authorized');
  assert.equal(r.totalCharged, 0); assert.equal(r.totalCaptured, 0); assert.equal(r.configuredGatewayOption, 'INITIALPRICE');
  f.advance(23 * 3600000); await f.service.settle('pi_paid'); await f.service.tick();
  assert.equal(f.db.rows.get('rentals/pi_paid').status, 'rented'); assert.deepEqual(f.calls, []);
});
test('Event Simple free return releases the $1 hold without capture or refund and records the processor result', async () => {
  const f = eventSimpleFixture(), e = await f.event(); await f.service.ingest(f.installation, f.kiosk, e);
  f.advance(60000); await f.service.ingest(f.installation, f.kiosk, returnEvent(f, e));
  await f.service.tick(); await f.service.tick();
  assert.deepEqual(f.calls.map(c => c[0]), ['cancel']);
  const r = f.db.rows.get('rentals/pi_paid');
  assert.equal(r.status, 'returned'); assert.equal(r.paymentResolution, 'released');
  assert.equal(r.totalCharged, 0); assert.equal(r.totalCaptured, 0); assert.equal(r.totalRefunded, 0); assert.equal(r.totalReleased, 1);
  assert.equal(r.refundStatus, undefined);
  assert.deepEqual(r.paymentSettlement, {status: 'completed', finalChargeCents: 0, refundCents: 0, releasedCents: 100, settledAt: new Date(f.clock()).toISOString()});
});
test('Event Simple overdue charges $55 once and releases the small hold only when due', async () => {
  const f = eventSimpleFixture(), e = await f.event(); await f.service.ingest(f.installation, f.kiosk, e);
  f.advance(86400000 - 1); await f.service.tick(); assert.deepEqual(f.calls, []);
  f.advance(1); await f.service.tick(); await f.service.tick();
  assert.deepEqual(f.calls.map(c => c[0]), ['overage', 'cancel']);
  assert.equal(f.calls[0][1].amount, 5500);
  assert.equal(f.calls[0][1].description, 'Chargerent US8001 rental - Ref ACTION-001');
  assert.equal(f.calls[0][1].statement_descriptor_suffix, 'ACTION-001');
  const r = f.db.rows.get('rentals/pi_paid');
  assert.equal(r.status, 'purchased'); assert.equal(r.returnTime, undefined);
  assert.equal(r.paymentResolution, 'captured'); assert.equal(r.totalCharged, 55); assert.equal(r.totalCaptured, 55); assert.equal(r.totalReleased, 1);
});
test('Event Simple overdue cannot collect the verification hold when the final card payment fails', async () => {
  const f = eventSimpleFixture(), e = await f.event(); await f.service.ingest(f.installation, f.kiosk, e);
  f.db.rows.get('rentals/pi_paid').reusablePaymentMethod = null;
  f.advance(86400000); await f.service.tick();
  assert.deepEqual(f.calls, []); assert.equal(f.intents.get(e.paymentIntentId).status, 'requires_capture');
  assert.equal(f.db.rows.get('rentals/pi_paid').localSettlement.state, 'retry');
});
test('Event Simple final charge survives a lost cancellation response without collecting twice', async () => {
  const f = eventSimpleFixture(), e = await f.event(); await f.service.ingest(f.installation, f.kiosk, e);
  const cancel = f.stripe.paymentIntents.cancel;
  f.stripe.paymentIntents.cancel = async (...args) => { await cancel(...args); throw new Error('response lost'); };
  f.advance(86400000); await f.service.tick();
  assert.equal(f.db.rows.get('rentals/pi_paid').localSettlement.state, 'retry');
  f.advance(60000); await f.service.tick();
  assert.equal(f.db.rows.get('rentals/pi_paid').localSettlement.state, 'completed');
  assert.equal(f.calls.filter(c => c[0] === 'overage').length, 1);
  assert.equal(f.calls.filter(c => c[0] === 'capture').length, 0);
});
test('Event Simple expired verification hold waits until overdue before collecting the final fee', async () => {
  const f = eventSimpleFixture(), e = await f.event(); await f.service.ingest(f.installation, f.kiosk, e);
  Object.assign(f.intents.get(e.paymentIntentId), {status: 'canceled', amount_capturable: 0});
  await f.service.settle('pi_paid'); assert.deepEqual(f.calls, []);
  f.advance(86400000); await f.service.tick();
  assert.equal(f.db.rows.get('rentals/pi_paid').totalCharged, 55);
  assert.deepEqual(f.calls.map(c => c[0]), ['overage']);
});
test('a delayed on-time Event Simple return refunds the final overdue payment without changing physical return time', async () => {
  const f = eventSimpleFixture(), e = await f.event(); await f.service.ingest(f.installation, f.kiosk, e);
  f.advance(60000); const returned = returnEvent(f, e);
  f.advance(86400000); await f.service.tick();
  await f.service.ingest(f.installation, f.kiosk, returned); await f.service.tick();
  const r = f.db.rows.get('rentals/pi_paid');
  assert.equal(r.returnTime, returned.occurredAt); assert.equal(r.status, 'returned');
  assert.equal(r.localSettlement.state, 'completed'); assert.equal(r.paymentResolution, 'refunded');
  assert.equal(r.totalCaptured, 55); assert.equal(r.totalRefunded, 55); assert.equal(r.totalCharged, 0); assert.equal(r.totalReleased, 1);
});
test('Event Simple rejects an automatically captured payment against its new authorization snapshot', async () => {
  const f = eventSimpleFixture(), e = await f.event();
  Object.assign(f.intents.get(e.paymentIntentId), {capture_method: 'automatic', status: 'succeeded'});
  await assert.rejects(f.service.ingest(f.installation, f.kiosk, e), /does not match/);
  assert.equal(f.db.rows.has('rentals/pi_paid'), false);
});
test('legacy automatic initial payments still refund and record the actual captured/refunded totals', async () => {
  const f = fixture('INITIALPRICE'), e = await f.event(); await f.service.ingest(f.installation, f.kiosk, e);
  f.db.rows.get('rentals/pi_paid').pricingSnapshot.rate = [{time: 1440, price: 0}];
  f.advance(60000); await f.service.ingest(f.installation, f.kiosk, returnEvent(f, e)); await f.service.tick();
  const r = f.db.rows.get('rentals/pi_paid');
  assert.equal(r.paymentResolution, 'refunded'); assert.equal(r.totalCharged, 0); assert.equal(r.totalCaptured, 2);
  assert.equal(r.totalRefunded, 2); assert.equal(r.totalReleased, 0);
  assert.equal(r.refundStatus, 'refunded'); assert.equal(r.refundAmount, 2);
});
test('Touch defaults to touchscreen menus and explicit false is bound to the station pricing version for both vendors', async () => {
  for (const vendor of ['lita', 'besiter']) {
    const f = fixture();
    f.kiosk.hardware.vendor = vendor; f.installation.hardwareVendor = vendor;
    if (vendor === 'besiter') {
      f.kiosk.hardware.slotsPerBoard = 4;
      f.kiosk.modules[0].slots = Array.from({length: 4}, (_, i) => ({position: i + 1, sn: '', present: false}));
    }
    const original = await f.service.configuration(f.installation, f.kiosk);
    assert.equal(original.pricing.touch, true);
    f.kiosk.pricing.touch = false;
    const direct = await f.service.configuration(f.installation, f.kiosk);
    assert.equal(direct.pricing.touch, false);
    assert.notEqual(direct.pricingVersion, original.pricingVersion);
    assert.equal(direct.pricing.paymentAmountCents, original.pricing.paymentAmountCents);
    assert.deepEqual(direct.pricing.paymentTerms, original.pricing.paymentTerms);
    f.kiosk.pricing.touch = true;
    assert.equal((await f.service.configuration(f.installation, f.kiosk)).pricing.touch, true);
  }
});
test('a disabled touchscreen cannot turn no-card mode into automatic dispensing', async () => {
  const f = fixture(); f.kiosk.pricing.offline = true; f.kiosk.pricing.touch = false;
  await assert.rejects(f.service.configuration(f.installation, f.kiosk), /Touch to be on/);
});
test('duplicate and concurrent event delivery creates one rental', async () => {
  const f = fixture(), e = await f.event();
  await Promise.all([f.service.ingest(f.installation, f.kiosk, e), f.service.ingest(f.installation, f.kiosk, e)]);
  await f.service.ingest(f.installation, f.kiosk, e);
  assert.equal([...f.db.rows.keys()].filter(k => k.startsWith('rentals/')).length, 1);
});
test('event identity reuse and one payment used for two rentals are rejected', async () => {
  const f = fixture(), e = await f.event(); await f.service.ingest(f.installation, f.kiosk, e);
  await assert.rejects(f.service.ingest(f.installation, f.kiosk, {...e, slot: 2}), /different contents/);
  await assert.rejects(f.service.ingest(f.installation, f.kiosk, {...e, eventId: 'other-event-001'}), /already has a rental/);
});
test('wrong amount/account mode/station/version or unaccepted payment cannot become a rental', async () => {
  for (const change of [{amount: 1}, {livemode: true}, {currency: 'cad'}, {status: 'processing'}, {capture_method: 'automatic'}, {metadata: {}}]) {
    const f = fixture(), e = await f.event(); Object.assign(f.intents.get(e.paymentIntentId), change);
    await assert.rejects(f.service.ingest(f.installation, f.kiosk, e)); assert.equal(f.db.rows.has('rentals/pi_paid'), false);
  }
});
test('a numeric or changed serial and missing physical proof are rejected', async () => {
  const f = fixture(), e = await f.event();
  await assert.rejects(f.service.ingest(f.installation, f.kiosk, {...e, chargerId: 123}));
  await assert.rejects(f.service.ingest(f.installation, f.kiosk, {...e, proof: 'ack_only'}));
});
test('return uploaded before rental remains pending and later settles once, from physical times', async () => {
  const f = fixture(), e = await f.event(); f.advance(600000);
  const returned = {eventId: 'return-event-001', type: 'return', stationId: 'US8001', provisionId: 'id-test', vendor: 'lita',
    occurredAt: new Date(f.clock()).toISOString(), chargerId: e.chargerId, board: 1, slot: 2};
  await f.service.ingest(f.installation, f.kiosk, returned); await f.service.tick(); assert.deepEqual(f.calls, []);
  await f.service.ingest(f.installation, f.kiosk, e);
  await f.service.tick(); await f.service.tick();
  const rental = f.db.rows.get('rentals/pi_paid');
  assert.equal(rental.returnTime, returned.occurredAt); assert.equal(rental.returnSlotid, 2);
  assert.equal(rental.localSettlement.state, 'completed');
  assert.equal(f.calls.filter(c => c[0] === 'capture').length, 1); assert.equal(f.calls[0][2].amount_to_capture, 200);
});
test('return receipt correlates its exact charger and rental before billing, without another payment', async () => {
  const receiptService = createReceiptService({store: {getRental: async () => null}, signingKey: 'test-return-receipt-signing-key-123456789', publicBaseUrl: 'https://example.test/media-kiosk'});
  const f = fixture('FULLPRICE', {receiptService}), e = await f.event();
  await f.service.ingest(f.installation, f.kiosk, e); f.advance(600000);
  const returned = {eventId: 'return-receipt-001', type: 'return', stationId: 'US8001', provisionId: 'id-test', vendor: 'lita',
    occurredAt: new Date(f.clock()).toISOString(), chargerId: e.chargerId, board: 1, slot: 2};
  await f.service.ingest(f.installation, f.kiosk, returned);
  const result = await f.service.returnReceipt(f.installation, returned.eventId);
  assert.equal(result.state, 'completed'); assert.equal(result.receipt.transactionId, e.paymentIntentId);
  assert.equal(new URL(result.receipt.receiptUrl).pathname, '/media-kiosk/receipt/pi_paid');
  assert.ok(new URL(result.receipt.receiptUrl).searchParams.get('key'));
  assert.deepEqual(f.calls, []); // Receipt availability does not claim final settlement.
  assert.equal(f.db.rows.get('rentals/pi_paid').returnSlotid, 2);
  assert.deepEqual(await f.service.returnReceipt(f.installation, returned.eventId), result);
  await f.service.tick(); await f.service.tick();
  assert.equal(f.calls.filter(c => c[0] === 'capture').length, 1);
  assert.deepEqual((await f.service.returnReceipt(f.installation, returned.eventId)).receipt, result.receipt);
  await assert.rejects(f.service.returnReceipt({...f.installation, id: 'b'.repeat(64)}, returned.eventId), /not found/);
  await assert.rejects(f.service.returnReceipt(f.installation, e.eventId), /not found/);
});
test('offline return receipt remains pending until its rental arrives and never uses a different Stripe environment', async () => {
  const receiptService = createReceiptService({store: {getRental: async () => null}, signingKey: 'test-return-receipt-signing-key-123456789', publicBaseUrl: 'https://example.test'});
  const f = fixture('FULLPRICE', {receiptService}), e = await f.event(); f.advance(600000);
  const returned = {eventId: 'return-offline-001', type: 'return', stationId: 'US8001', provisionId: 'id-test', vendor: 'lita',
    occurredAt: new Date(f.clock()).toISOString(), chargerId: e.chargerId, board: 1, slot: 2};
  f.db.rows.set('rentals/pi_live', {billingOwner: OWNER, stripeMode: 'live', stripeAccountCountry: 'US', rentalStationid: 'US8001',
    chargerid: e.chargerId, rentalTime: new Date(f.clock() - 1).toISOString()});
  await f.service.ingest(f.installation, f.kiosk, returned);
  assert.deepEqual(await f.service.returnReceipt(f.installation, returned.eventId), {ack: returned.eventId, state: 'pending', receipt: null, noMatchingRental: true});
  await f.service.ingest(f.installation, f.kiosk, e);
  const result = await f.service.returnReceipt(f.installation, returned.eventId);
  assert.equal(result.receipt.transactionId, 'pi_paid');
  assert.equal(f.db.rows.get('rentals/pi_live').returnTime, undefined);
});
test('failed vend cancels the original authorization, but uncertain vend never cancels or re-vends', async () => {
  for (const type of ['failed', 'uncertain']) {
    const f = fixture(), e = await f.event({type}); await f.service.ingest(f.installation, f.kiosk, e);
    await f.service.tick();
    assert.equal(f.calls.length, type === 'failed' ? 1 : 0); assert.equal(f.db.rows.has('rentals/pi_paid'), false);
  }
});
test('failed INITIALPRICE vend refunds through a stable idempotency key', async () => {
  const f = fixture('INITIALPRICE'), e = await f.event({type: 'failed'});
  await f.service.ingest(f.installation, f.kiosk, e); await f.service.tick(); await f.service.tick();
  assert.equal(f.calls.length, 1); assert.equal(f.calls[0][0], 'refund');
});
test('settlement worker cannot touch an Amazon-owned rental', async () => {
  const f = fixture(); f.db.rows.set('rentals/pi_other', {billingOwner: 'amazon_v2', status: 'returned'});
  await f.service.settle('pi_other'); await f.service.tick(); assert.deepEqual(f.calls, []);
});
test('not-returned rental captures the configured purchase amount', async () => {
  const f = fixture(), e = await f.event(); await f.service.ingest(f.installation, f.kiosk, e); f.advance(8 * 86400000);
  await f.service.tick(); assert.equal(f.calls[0][2].amount_to_capture, 3000);
  assert.equal(f.db.rows.get('rentals/pi_paid').status, 'purchased');
  assert.equal(f.db.rows.get('rentals/pi_paid').purchaseCharge.state, 'captured');
});
test('a confirmed purchase remains Purchased when physically returned after cutoff', async () => {
  const f = fixture(), e = await f.event();
  await f.service.ingest(f.installation, f.kiosk, e);
  f.advance(8 * 86400000);
  await f.service.tick();
  const returned = returnEvent(f, e);
  await f.service.ingest(f.installation, f.kiosk, returned);
  await f.service.tick();
  const rental = f.db.rows.get('rentals/pi_paid');
  assert.equal(rental.status, 'purchased');
  assert.equal(rental.returnTime, returned.occurredAt);
  assert.equal(rental.physicalReturnStatus, 'returned');
  assert.equal(rental.returnedAfterPurchaseCutoff, true);
  assert.equal(rental.purchaseCharge.amountCents, 3000);
  assert.equal(rental.totalCharged, 30);
});
test('INITIALPRICE overage reuses the generated card and one final-charge idempotency key', async () => {
  const f = fixture('INITIALPRICE'), e = await f.event(); await f.service.ingest(f.installation, f.kiosk, e); f.advance(8 * 86400000);
  await f.service.tick(); await f.service.tick();
  assert.equal(f.calls.filter(c => c[0] === 'overage').length, 1);
  assert.equal(f.calls[0][1].amount, 2800); assert.equal(f.calls[0][1].payment_method, 'pm_saved');
});
test('heartbeat preserves dashboard configuration and does not regress on older observations', async () => {
  const f = fixture(); f.db.rows.get('kiosks/id-test').modules[0].configuration = 'preserved';
  const event = {eventId: 'heartbeat-event-001', type: 'heartbeat', stationId: 'US8001', provisionId: 'id-test', vendor: 'lita',
    occurredAt: new Date(f.clock()).toISOString(), online: true, modules: [{id: '1', position: 1, slots: [{position: 1, present: true, chargerId: 'LC001AB', batteryLevel: 90}, {position: 2, present: false}]}]};
  await f.service.ingest(f.installation, f.kiosk, event);
  const stored = f.db.rows.get('kiosks/id-test'); assert.equal(stored.modules[0].configuration, 'preserved'); assert.equal(stored.modules[0].slots[0].sn, 'LC001AB');
  await f.service.ingest(f.installation, f.kiosk, {...event, eventId: 'heartbeat-event-002', online: false, occurredAt: new Date(f.clock() - 5000).toISOString()});
  assert.equal(f.db.rows.get('kiosks/id-test').online, true);
});
test('payment metadata contract can be checked independently of SDK return values', () => {
  assert.throws(() => verifyPayment({id: 'pi_test', metadata: {}}, {paymentIntentId: 'pi_test'}, {}, {}));
});

test('expired FULLPRICE authorization uses the saved card once at the configured due date', async () => {
  const f = fixture(), e = await f.event(); await f.service.ingest(f.installation, f.kiosk, e);
  Object.assign(f.intents.get(e.paymentIntentId), {status: 'canceled', amount_capturable: 0}); f.advance(8 * 86400000); await f.service.tick(); await f.service.tick();
  assert.equal(f.calls.filter(c => c[0] === 'overage').length, 1); assert.equal(f.calls[0][1].amount, 3000);
});
test('a settlement with lost Stripe response stops automated financial retries before the idempotency window expires', async () => {
  const f = fixture(), e = await f.event(); await f.service.ingest(f.installation, f.kiosk, e); f.advance(8 * 86400000);
  f.stripe.paymentIntents.capture = async () => { f.calls.push(['attempt']); throw new Error('timeout'); };
  await f.service.tick(); f.advance(24 * 3600000); await f.service.tick();
  assert.equal(f.calls.length, 1); assert.equal(f.db.rows.get('rentals/pi_paid').localSettlement.state, 'verification_pending');
});
test('remote commands are claimed once and must be completed by the assigned installation', async () => {
  const f = fixture(); const kiosk = f.db.rows.get('kiosks/id-test');
  Object.assign(kiosk, {online: true, localHeartbeatAt: new Date(f.clock()).toISOString()});
  kiosk.modules[0].slots = [{position: 1, chargerId: 'LC001AB', present: true}, {position: 2, present: false}];
  const input = {requestId: 'remote-command-001', stationid: 'US8001', action: 'eject slot', moduleid: '1', slotid: 1};
  const queued = await f.service.commands.queue(input, {isAdmin: true}); assert.equal(queued.targets[0].chargerId, 'LC001AB');
  assert.equal((await f.service.commands.claim(f.installation)).id, input.requestId);
  assert.equal(await f.service.commands.claim(f.installation), null);
  await assert.rejects(f.service.commands.complete({...f.installation, id: 'other'}, input.requestId, {state: 'completed'}));
  await f.service.commands.complete(f.installation, input.requestId, {state: 'completed'});
  assert.equal((await f.service.commands.status(input.requestId, {isAdmin: true})).state, 'completed');
});
test('dashboard Rent, Eject All, and fixed counts delegate selection to updated kiosks', async () => {
  const f = fixture(); const kiosk = f.db.rows.get('kiosks/id-test');
  Object.assign(kiosk, {online: true, localHeartbeatAt: new Date(f.clock()).toISOString(),
    localController: {staffEjectSelection: true}, info: {client: 'ACME'}});
  const actions = [['rent', undefined, 'RENT'], ['eject all', undefined, 'ALL'],
    ['eject count', 5, 'FIVE'], ['eject count', 10, 'TEN']];
  for (const [action, slotid, selection] of actions) {
    const input = {requestId: `staff-eject-${selection}`, stationid: 'US8001', action, slotid};
    const auth = {profile: {clientId: 'ACME', features: {rentals: true}, commands: {eject: true, eject_multiple: true}}};
    await assert.rejects(f.service.commands.queue(input, {profile: {...auth.profile, clientId: 'OTHER'}}), /Not allowed/);
    const queued = await f.service.commands.queue(input, auth);
    assert.equal(queued.selection, selection);
    assert.deepEqual(queued.targets, []);
    const claimed = await f.service.commands.claim(f.installation);
    assert.equal(claimed.selection, selection);
    await f.service.commands.complete(f.installation, input.requestId, {state: 'completed'});
    assert.equal((await f.service.commands.status(input.requestId, auth)).state, 'completed');
  }
  const rent = {requestId: 'legacy-staff-rent-001', stationid: 'US8001', action: 'rent'};
  await assert.rejects(f.service.commands.queue(rent, {profile: {clientId: 'ACME', commands: {eject: true}}}), /Not allowed/);
  kiosk.localController.staffEjectSelection = false;
  await assert.rejects(f.service.commands.queue(rent, {isAdmin: true}), /updated kiosk app/);
});

test('remote command refuses a customer reservation and stale station heartbeat', async () => {
  const f = fixture(); const kiosk = f.db.rows.get('kiosks/id-test');
  Object.assign(kiosk, {online: true, localHeartbeatAt: new Date(f.clock()).toISOString(), localController: {pending: true}});
  const input = {requestId: 'remote-command-001', stationid: 'US8001', action: 'check'};
  await assert.rejects(f.service.commands.queue(input, {isAdmin: true}), /reserved/); kiosk.localController.pending = false; f.advance(60000);
  await assert.rejects(f.service.commands.queue(input, {isAdmin: true}), /stale/);
});

test('transaction reload admits a reserved supported controller without any motor targets and is idempotent', async () => {
  const f = fixture(); const kiosk = f.db.rows.get('kiosks/id-test');
  Object.assign(kiosk, {online: true, localHeartbeatAt: new Date(f.clock()).toISOString(),
    localController: {pending: true, transactionFlowReset: true, readerRecovery: true}});
  const input = {requestId: 'transaction-reset-001', stationid: 'US8001', action: 'reload ui'};
  const queued = await f.service.commands.queue(input, {isAdmin: true});
  assert.deepEqual(queued.targets, []);
  assert.equal((await f.service.commands.queue(input, {isAdmin: true})).id, queued.id);
  assert.equal((await f.service.commands.claim(f.installation)).id, queued.id);
  assert.equal(await f.service.commands.claim(f.installation), null);
  await f.service.commands.complete(f.installation, queued.id,
    {state: 'failed', message: 'Payment cancellation is not confirmed.'});
  const result = await f.service.commands.status(queued.id, {isAdmin: true});
  assert.equal(result.state, 'failed'); assert.match(result.message, /not confirmed/);
  assert.deepEqual(f.calls, []);
});

test('transaction reload requires the reload permission in the assigned client scope', async () => {
  const f = fixture(); const kiosk = f.db.rows.get('kiosks/id-test');
  Object.assign(kiosk, {online: true, info: {rep: 'VENUE'}, localHeartbeatAt: new Date(f.clock()).toISOString(),
    localController: {pending: true, transactionFlowReset: true, readerRecovery: true}});
  const input = {requestId: 'transaction-reset-permission', stationid: 'US8001', action: 'reload ui'};
  for (const profile of [{clientId: 'OTHER', commands: {reload: true}},
    {clientId: 'VENUE', commands: {eject: true, reboot: true}}, {clientId: 'VENUE', commands: {}}])
    await assert.rejects(f.service.commands.queue(input, {profile}), /Not allowed/);
  const auth = {profile: {clientId: 'VENUE', commands: {reload: true}}};
  assert.equal((await f.service.commands.queue(input, auth)).state, 'queued');
  await assert.rejects(f.service.commands.status(input.requestId, {profile: {clientId: 'OTHER', commands: {reload: true}}}), /Not allowed/);
  assert.equal((await f.service.commands.status(input.requestId, auth)).action, 'reload ui');
});

test('transaction reload rejects older apps and stale heartbeat evidence', async () => {
  const f = fixture(); const kiosk = f.db.rows.get('kiosks/id-test');
  Object.assign(kiosk, {online: true, localHeartbeatAt: new Date(f.clock()).toISOString(), localController: {pending: true}});
  const input = {requestId: 'transaction-reset-old-app', stationid: 'US8001', action: 'reload ui'};
  for (const capability of [undefined, false, 'true']) {
    kiosk.localController.transactionFlowReset = capability;
    await assert.rejects(f.service.commands.queue(input, {isAdmin: true}), /updated kiosk app/);
  }
  kiosk.localController.transactionFlowReset = true; kiosk.localController.readerRecovery = true;
  f.advance(46000);
  await assert.rejects(f.service.commands.queue(input, {isAdmin: true}), /stale/);
  assert.equal(f.db.rows.has('localStationCommands/' + input.requestId), false);
});

test('transaction reset capability is copied only from an explicit current controller heartbeat', async () => {
  const f = fixture();
  const heartbeat = {eventId: 'reset-heartbeat-001', type: 'heartbeat', stationId: 'US8001', provisionId: 'id-test', vendor: 'lita',
    occurredAt: new Date(f.clock()).toISOString(), online: true, pending: true, transactionFlowReset: true, readerRecovery: true, appExit: true,
    modules: [{position: 1, slots: [{position: 1, chargerId: 'LC001AB', present: true, batteryLevel: 100}, {position: 2, present: false}]}]};
  await f.service.ingest(f.installation, f.kiosk, heartbeat);
  assert.equal(f.db.rows.get('kiosks/id-test').localController.transactionFlowReset, true);
  assert.equal(f.db.rows.get('kiosks/id-test').localController.appExit, true);
  f.advance(1000);
  await f.service.ingest(f.installation, f.kiosk, {...heartbeat, eventId: 'reset-heartbeat-002',
    occurredAt: new Date(f.clock()).toISOString(), transactionFlowReset: 'true', appExit: 'true'});
  assert.equal(f.db.rows.get('kiosks/id-test').localController.transactionFlowReset, false);
  assert.equal(f.db.rows.get('kiosks/id-test').localController.appExit, false);
});

test('remote eject admission requires a fresh controller with the explicit idle-card handoff capability', async () => {
  const f = fixture(), kiosk = f.db.rows.get('kiosks/id-test');
  Object.assign(kiosk, {online: true, localHeartbeatAt: new Date(f.clock()).toISOString(), localController: {pending: true}});
  kiosk.modules[0].slots = [{position: 1, chargerId: 'LC001AB', present: true}, {position: 2, present: false}];
  const input = {requestId: 'idle-handoff-eject', stationid: 'US8001', action: 'eject slot', moduleid: '1', slotid: 1};
  for (const flags of [{}, {idleCardCollection: true}, {maintenanceHandoff: true}, {maintenanceHandoff: true, idleCardCollection: false}]) {
    kiosk.localController = {pending: true, ...flags};
    await assert.rejects(f.service.commands.queue(input, {isAdmin: true}), /reserved/);
  }
  kiosk.localController = {pending: true, maintenanceHandoff: true, idleCardCollection: true};
  await assert.rejects(f.service.commands.queue(input, {profile: {clientId: 'OTHER', commands: {eject: true}}}), /Not allowed/);
  assert.equal((await f.service.commands.queue(input, {isAdmin: true})).state, 'queued');
  assert.deepEqual(f.calls, []); // Admission performs no payment or physical action.
  f.advance(60000);
  await assert.rejects(f.service.commands.queue({...input, requestId: 'stale-handoff-eject'}, {isAdmin: true}), /stale/);
});

test('only signed controller heartbeats advertising handoff can mark a reserved controller idle', async () => {
  const f = fixture();
  const heartbeat = {eventId: 'handoff-heartbeat', type: 'heartbeat', stationId: 'US8001', provisionId: 'id-test', vendor: 'lita',
    occurredAt: new Date(f.clock()).toISOString(), online: true, pending: true, idleCardCollection: true,
    modules: [{position: 1, slots: [{position: 1, chargerId: 'LC001AB', present: true, batteryLevel: 100}, {position: 2, present: false}]}]};
  await f.service.ingest(f.installation, f.kiosk, heartbeat);
  assert.equal(f.db.rows.get('kiosks/id-test').localController.idleCardCollection, false);
  f.advance(1000);
  await f.service.ingest(f.installation, f.kiosk, {...heartbeat, eventId: 'handoff-heartbeat-supported', occurredAt: new Date(f.clock()).toISOString(), maintenanceHandoff: true});
  assert.equal(f.db.rows.get('kiosks/id-test').localController.idleCardCollection, true);
  f.advance(1000);
  await f.service.ingest(f.installation, f.kiosk, {...heartbeat, eventId: 'handoff-heartbeat-paying', occurredAt: new Date(f.clock()).toISOString(), maintenanceHandoff: true, pending: false});
  assert.equal(f.db.rows.get('kiosks/id-test').localController.idleCardCollection, false);
});

test('an offline heartbeat without inventory cannot erase the provisioned topology', async () => {
  const f = fixture(); await f.service.ingest(f.installation, f.kiosk, {eventId: 'heartbeat-empty-001', type: 'heartbeat',
    stationId: 'US8001', provisionId: 'id-test', vendor: 'lita', occurredAt: new Date(f.clock()).toISOString(), online: false, modules: []});
  assert.equal(f.db.rows.get('kiosks/id-test').modules[0].slots.length, 2);
  const e = await f.event(); await f.service.ingest(f.installation, f.kiosk, e);
});
test('multiple physical boards keep one dashboard module and map slot positions consistently', async () => {
  const f = fixture(); f.kiosk.hardware.boardCount = 2;
  f.kiosk.modules[0].slots = [1,2,3,4].map(position => ({position}));
  const e = await f.event({board: 2, slot: 1}); await f.service.ingest(f.installation, f.kiosk, e);
  assert.equal(f.db.rows.get('rentals/pi_paid').rentalModuleid, '1');
  assert.equal(f.db.rows.get('rentals/pi_paid').rentalSlotid, 3);
});
test('a verified inspection resolves the uncertain event with a separate immutable audit report', async () => {
  const f = fixture(), e = await f.event({type: 'uncertain'}); await f.service.ingest(f.installation, f.kiosk, e);
  await f.service.ingest(f.installation, f.kiosk, {...e, eventId: 'inspection-event-001', type: 'rental', proof: 'physical_inspection', physicallyVerified: true, resolvesEventId: e.eventId});
  assert.equal(f.db.rows.get('rentals/pi_paid').vendState, 'dispensed');
  const original = [...f.db.rows.values()].find(v => v.event?.eventId === e.eventId);
  assert.equal(original.state, 'resolved');
});

test('local dashboard commands preserve tenant scope and operator permissions', async () => {
  const f = fixture(); const kiosk = f.db.rows.get('kiosks/id-test');
  Object.assign(kiosk, {online: true, localHeartbeatAt: new Date(f.clock()).toISOString(), info: {client: 'VENUE'}});
  const input = {requestId: 'client-command-001', stationid: 'US8001', action: 'check'};
  await assert.rejects(f.service.commands.queue(input, {profile: {clientId: 'OTHER', commands: {update: true}}}), /Not allowed/);
  await assert.rejects(f.service.commands.queue(input, {profile: {clientId: 'VENUE', commands: {}}}), /Not allowed/);
  assert.equal((await f.service.commands.queue(input, {profile: {clientId: 'VENUE', commands: {update: true}}})).state, 'queued');
});

test('dashboard Disable and Enable save rental settings without queuing an APK command or changing inventory', async () => {
  const f = fixture();
  f.kiosk.active = true;
  f.db.rows.set('kiosks/other-station', {...structuredClone(f.kiosk), stationid: 'US8002'});
  const before = structuredClone(f.kiosk), other = structuredClone(f.db.rows.get('kiosks/other-station'));
  const input = {requestId: 'disable-rentals-001', stationid: 'US8001', action: 'disable'};
  const disabled = await f.service.commands.queue(input, {uid: 'operator-001', isAdmin: true});
  const current = f.db.rows.get('kiosks/id-test');
  assert.equal(disabled.state, 'completed'); assert.deepEqual(disabled.targets, []);
  assert.deepEqual(current, {...before, enabled: false, disabled: true});
  assert.deepEqual(disabled.kiosk, {stationid: 'US8001', enabled: false, disabled: true});
  assert.match(disabled.message, /next online sync/);
  assert.equal(f.db.rows.get('localStationCommands/disable-rentals-001').requestedBy, 'operator-001');
  assert.equal(await f.service.commands.claim(f.installation), null);
  await assert.rejects(f.service.configuration(f.installation, current), /disabled for new rentals/);
  await f.service.commands.queue({...input, requestId: 'enable-rentals-002', action: 'enable'}, {isAdmin: true});
  assert.deepEqual(f.db.rows.get('kiosks/id-test'), {...before, enabled: true, disabled: false});
  assert.ok((await f.service.configuration(f.installation, f.db.rows.get('kiosks/id-test'))).pricingVersion);
  assert.deepEqual(f.db.rows.get('kiosks/other-station'), other);
  assert.deepEqual(f.calls, []);
});

test('kiosk rental controls use the dashboard setting and remain reachable while rentals are disabled', async () => {
  const f = fixture(), {tokenHash} = require('./kioskTerminal');
  const token = 't'.repeat(48), installation = {...f.installation, id: tokenHash(token), slotNumbers: [1, 2]};
  f.db.rows.set(`kioskInstallations/${installation.id}`, installation);
  const headers = {authorization: `Bearer ${token}`, 'x-chargerent-station': installation.stationId};
  const request = {path: '/v1/rental-availability', headers};
  const disable = {method: 'POST', ...request, body: {enabled: false, stationid: 'USOTHER', requestId: 'staff-disable-001'}};
  const before = structuredClone(f.kiosk);
  await assert.rejects(f.service.handle({...disable, headers: {...headers, 'x-chargerent-station': 'USOTHER'}}), {status: 403});
  assert.deepEqual(await f.service.handle(disable), {requestId: 'staff-disable-001', enabled: false, active: true});
  assert.deepEqual(f.db.rows.get('kiosks/id-test'), {...before, enabled: false, disabled: true});
  assert.deepEqual(await f.service.handle({method: 'GET', ...request}), {enabled: false, active: true});
  await assert.rejects(f.service.handle({method: 'GET', headers, path: '/v1/config'}), {code: 'disabled'});
  assert.deepEqual(await f.service.handle({method: 'GET', headers, path: '/v1/commands'}), {command: null});
  await f.service.commands.queue({requestId: 'dashboard-enable-002', stationid: installation.stationId, action: 'enable'}, {isAdmin: true});
  assert.deepEqual(await f.service.handle(disable), {requestId: 'staff-disable-001', enabled: true, active: true});
  assert.equal((await f.service.handle({method: 'GET', ...request})).enabled, true);
});

test('rental availability saves offline and during a pending checkout without clearing reservations or reactivating the station', async () => {
  const f = fixture();
  Object.assign(f.kiosk, {active: false, online: false, localHeartbeatAt: '2020-01-01T00:00:00Z',
    localController: {pending: true, readerReady: false}, localCheckout: {transactionId: 'in-progress'}});
  const before = structuredClone(f.kiosk);
  for (const action of ['disable', 'enable']) {
    await f.service.commands.queue({stationid: 'US8001', action, requestId: `${action}-offline-001`}, {isAdmin: true});
    assert.deepEqual(f.db.rows.get('kiosks/id-test'), {...before, enabled: action === 'enable', disabled: action === 'disable'});
  }
  assert.deepEqual(f.calls, []);
});

test('an online inventory heartbeat cannot silently re-enable disabled rentals', async () => {
  const f = fixture();
  await f.service.commands.queue({stationid: 'US8001', action: 'disable', requestId: 'disable-before-heartbeat'}, {isAdmin: true});
  await f.service.ingest(f.installation, f.db.rows.get('kiosks/id-test'), {
    eventId: 'disabled-heartbeat-001', type: 'heartbeat', stationId: 'US8001', provisionId: 'id-test', vendor: 'lita',
    occurredAt: new Date(f.clock()).toISOString(), online: true,
    modules: [{id: '1', position: 1, slots: [{position: 1, present: true, chargerId: 'LC001AB', batteryLevel: 90}, {position: 2, present: false}]}],
  });
  const current = f.db.rows.get('kiosks/id-test');
  assert.equal(current.online, true); assert.equal(current.count, 1);
  assert.equal(current.enabled, false); assert.equal(current.disabled, true);
  await assert.rejects(f.service.configuration(f.installation, current), /disabled for new rentals/);
});

test('both rental availability actions require scoped Disable permission rather than eject or edit permission', async () => {
  for (const action of ['disable', 'enable']) {
    const f = fixture(); f.kiosk.info = {client: 'VENUE', rep: 'PARTNER'};
    const input = {stationid: 'US8001', action, requestId: `${action}-access-001`};
    for (const auth of [undefined, {profile: {clientId: 'OTHER', commands: {disable: true}}},
      {profile: {clientId: 'VENUE', commands: {eject: true, edit: true, reload: true}}}]) {
      await assert.rejects(f.service.commands.queue(input, auth), {status: 403});
      assert.equal(f.db.rows.has(`localStationCommands/${input.requestId}`), false);
    }
    const receipt = await f.service.commands.queue(input, {profile: {clientId: 'venue', commands: {disable: true}}});
    assert.equal(receipt.state, 'completed');
    await assert.rejects(f.service.commands.status(input.requestId, {profile: {clientId: 'OTHER', commands: {disable: true}}}), {status: 403});
    assert.equal((await f.service.commands.status(input.requestId, {profile: {clientId: 'PARTNER', Commands: {disable: true}}})).state, 'completed');
  }
});

test('retrying an older Disable does not undo a newer Enable and request identities cannot be repurposed', async () => {
  const f = fixture(), auth = {isAdmin: true};
  const disable = {stationid: 'US8001', action: 'disable', requestId: 'availability-retry-001'};
  await f.service.commands.queue(disable, auth);
  await f.service.commands.queue({...disable, action: 'enable', requestId: 'availability-newer-002'}, auth);
  const retry = await f.service.commands.queue(disable, auth);
  assert.equal(retry.kiosk.enabled, true); assert.equal(retry.kiosk.disabled, false);
  assert.equal(f.db.rows.get('kiosks/id-test').enabled, true);
  await assert.rejects(f.service.commands.queue({...disable, action: 'enable'}, auth), /identity was reused/);
});

test('availability cannot cross a station reassignment or a concurrent client ownership change', async () => {
  for (const change of [{stationid: 'US8002'}, {info: {client: 'OTHER'}}]) {
    const f = fixture(); f.kiosk.info = {client: 'VENUE'};
    const run = f.db.runTransaction.bind(f.db);
    f.db.runTransaction = callback => {
      Object.assign(f.db.rows.get('kiosks/id-test'), change);
      return run(callback);
    };
    await assert.rejects(f.service.commands.queue({stationid: 'US8001', action: 'disable', requestId: 'assignment-race-001'},
        {profile: {clientId: 'VENUE', commands: {disable: true}}}), /assignment changed|Not allowed/);
    assert.equal(f.db.rows.get('kiosks/id-test').enabled, undefined);
  }
});

test('availability rejects missing, ambiguous and non-local stations without changing their settings', async () => {
  for (const state of ['missing', 'duplicate', 'remote']) {
    const f = fixture();
    if (state === 'missing') f.db.rows.delete('kiosks/id-test');
    if (state === 'duplicate') f.db.rows.set('kiosks/duplicate', structuredClone(f.kiosk));
    if (state === 'remote') f.kiosk.hardware.checkoutExecution = 'remote';
    await assert.rejects(f.service.commands.queue({stationid: 'US8001', action: 'disable', requestId: 'invalid-station-001'}, {isAdmin: true}),
        /uniquely assigned|not provisioned for local/);
    assert.equal(f.db.rows.has('localStationCommands/invalid-station-001'), false);
    assert.equal(f.db.rows.get('kiosks/id-test')?.enabled, undefined);
  }
});

test('a disabled station rejects new configuration but still reports a physical return and settles the existing rental', async () => {
  const f = fixture();
  const {tokenHash} = require('./kioskTerminal');
  const token = 'authenticated-installation-token-with-32-chars';
  const installation = Object.assign(f.installation, {id: tokenHash(token), packageName: 'com.chargerent.media.lab', stripeReaderType: 'stripe_m2', slotNumbers: [1, 2]});
  f.db.rows.set(`kioskInstallations/${installation.id}`, installation);
  const e = await f.event(); await f.service.ingest(installation, f.kiosk, e);
  const headers = {authorization: `Bearer ${token}`, 'x-chargerent-station': 'US8001'};
  await f.service.commands.queue({stationid: 'US8001', action: 'disable', requestId: 'disable-before-return'}, {isAdmin: true});
  for (const path of ['/v1/config', '/v1/reference-block', '/v1/terminal/connection-token']) {
    await assert.rejects(f.service.handle({method: path === '/v1/config' ? 'GET' : 'POST', path, headers, body: {}}), {status: 409, code: 'disabled'});
  }
  f.advance(60000);
  const back = returnEvent(f, e);
  const response = await f.service.handle({method: 'POST', path: '/v1/events', headers, body: back});
  assert.equal(response.ack, back.eventId);
  await f.service.tick();
  assert.equal(f.db.rows.get('rentals/pi_paid').status, 'returned');
  assert.equal(f.db.rows.get('rentals/pi_paid').localSettlement.state, 'completed');
  assert.equal(f.db.rows.get('kiosks/id-test').enabled, false);
  await f.service.commands.queue({stationid: 'US8001', action: 'enable', requestId: 'enable-after-return'}, {isAdmin: true});
  assert.ok((await f.service.handle({method: 'GET', path: '/v1/config', headers})).pricingVersion);
});

test('a failure or contradictory inspection cannot cancel an already proven rental', async () => {
  const f = fixture(), e = await f.event({type: 'uncertain'}); await f.service.ingest(f.installation, f.kiosk, e);
  await f.service.ingest(f.installation, f.kiosk, {...e, eventId: 'inspection-rented-001', type: 'rental', proof: 'physical_inspection', physicallyVerified: true, resolvesEventId: e.eventId});
  await assert.rejects(f.service.ingest(f.installation, f.kiosk, {...e, eventId: 'late-failed-001', type: 'failed'}), /already has a rental/);
  await assert.rejects(f.service.ingest(f.installation, f.kiosk, {...e, eventId: 'inspection-failed-001', type: 'failed', physicallyVerified: true, resolvesEventId: e.eventId}), /exact uncertain rental/);
  await f.service.tick(); assert.deepEqual(f.calls, []);
});
test('one local transaction cannot acquire two conflicting financial outcomes', async () => {
  const f = fixture(), e = await f.event({type: 'failed'}); await f.service.ingest(f.installation, f.kiosk, e);
  await assert.rejects(f.service.ingest(f.installation, f.kiosk, {...e, eventId: 'duplicate-failed-001'}), /already has a rental/);
  await assert.rejects(f.service.ingest(f.installation, f.kiosk, {...e, eventId: 'late-rental-001', type: 'rental'}), /already has a rental/);
  await f.service.tick(); assert.equal(f.calls.length, 1);
});
test('unknown-payment cleanup cannot refund a payment now owned by a rental', async () => {
  const f = fixture(), e = await f.event({type: 'failed'}); const failed = {...e}; delete failed.paymentIntentId;
  await f.service.ingest(f.installation, f.kiosk, failed);
  f.db.rows.set('rentals/pi_paid', {billingOwner: OWNER}); await f.service.tick();
  assert.deepEqual(f.calls, []);
  assert.equal([...f.db.rows.values()].find(v => v.event?.eventId === e.eventId).state, 'verification_pending');
});
test('a later return waits for the later offline rental rather than disappearing as a duplicate', async () => {
  const f = fixture(), e = await f.event(); await f.service.ingest(f.installation, f.kiosk, e);
  const returned = {eventId: 'return-first-001', type: 'return', stationId: 'US8001', provisionId: 'id-test', vendor: 'lita',
    occurredAt: new Date(f.clock() + 60000).toISOString(), chargerId: e.chargerId, board: 1, slot: 2};
  await f.service.ingest(f.installation, f.kiosk, returned); await f.service.tick(); f.advance(120000);
  const later = {...returned, eventId: 'return-later-001', occurredAt: new Date(f.clock()).toISOString()};
  await f.service.ingest(f.installation, f.kiosk, later); await f.service.tick();
  assert.equal([...f.db.rows.values()].find(v => v.event?.eventId === later.eventId).state, 'pending');
  const next = await f.event({eventId: 'rental-later-001', transactionId: 'transaction-002', paymentIntentId: 'pi_next', occurredAt: new Date(f.clock() - 30000).toISOString()});
  await f.service.ingest(f.installation, f.kiosk, next); await f.service.tick();
  assert.equal(f.db.rows.get('rentals/pi_next').returnTime, later.occurredAt);
});
test('a delayed on-time return refunds the excess purchase charge for both pricing options', async () => {
  for (const option of ['FULLPRICE', 'INITIALPRICE', 'EXPIRED_FULLPRICE']) {
    const f = fixture(option === 'INITIALPRICE' ? option : 'FULLPRICE'), e = await f.event();
    await f.service.ingest(f.installation, f.kiosk, e);
    const returned = {eventId: 'return-delayed-001', type: 'return', stationId: 'US8001', provisionId: 'id-test', vendor: 'lita',
      occurredAt: new Date(f.clock() + 600000).toISOString(), chargerId: e.chargerId, board: 1, slot: 2};
    if (option === 'EXPIRED_FULLPRICE') Object.assign(f.intents.get(e.paymentIntentId), {status: 'canceled', amount_capturable: 0});
    f.advance(8 * 86400000); await f.service.tick(); f.advance(2 * 86400000);
    await f.service.ingest(f.installation, f.kiosk, returned); await f.service.tick(); await f.service.tick();
    const refunds = f.calls.filter(c => c[0] === 'refund');
    assert.equal(refunds.length, 1, option); assert.equal(refunds[0][1].amount, 2800, option);
    assert.equal(f.db.rows.get('rentals/pi_paid').localSettlement.targetCents, 200, option);
  }
});
test('an unresolved dashboard refund blocks automatic settlement without blocking the physical return', async () => {
  const f = fixture(), e = await f.event(); await f.service.ingest(f.installation, f.kiosk, e);
  const rental = f.db.rows.get('rentals/pi_paid');
  rental.stripeRefund = {activeRequestId: 'dashboard-request'};
  f.advance(8 * 86400000); await f.service.settle('pi_paid');
  assert.deepEqual(f.calls, []);
  const returned = returnEvent(f, e); await f.service.ingest(f.installation, f.kiosk, returned); await f.service.tick();
  assert.equal(f.db.rows.get('rentals/pi_paid').returnTime, returned.occurredAt);
  assert.deepEqual(f.calls, []);
});
test('a late physical return preserves manual credits and refunds only the actual remaining money', async () => {
  for (const option of ['FULLPRICE', 'INITIALPRICE']) {
    const f = fixture(option), e = await f.event(); await f.service.ingest(f.installation, f.kiosk, e);
    const returned = {...returnEvent(f, e), occurredAt: new Date(f.clock() + 600000).toISOString()};
    f.advance(8 * 86400000); await f.service.tick();
    const r = f.db.rows.get('rentals/pi_paid');
    assert.equal(r.totalCaptured, 30);
    // Model a confirmed $10 dashboard credit against the final captured charge.
    const intent = r.finalPaymentIntentId || r.paymentIntentId;
    await f.stripe.refunds.create({payment_intent: intent, amount: 1000}, {idempotencyKey: 'dashboard-credit'});
    r.manualRefundCents = 1000;
    await f.service.ingest(f.installation, f.kiosk, returned); await f.service.tick(); await f.service.tick();
    const updated = f.db.rows.get('rentals/pi_paid');
    assert.equal(updated.totalCharged, 0, option);
    assert.equal(updated.totalRefunded, 30, option);
    assert.equal(updated.localSettlement.state, 'completed', option);
    assert.equal(updated.manualRefundCents, 1000, option);
    assert.equal(f.calls.filter(c => c[0] === 'refund').reduce((sum, c) => sum + c[1].amount, 0), 3000, option);
    assert.equal(f.calls.filter(c => c[0] === 'overage').length, option === 'INITIALPRICE' ? 1 : 0, option);
  }
});
test('a return arriving during final payment is reconciled without losing that payment identity', async () => {
  const f = fixture('INITIALPRICE'), e = await f.event(); await f.service.ingest(f.installation, f.kiosk, e);
  const create = f.stripe.paymentIntents.create;
  f.stripe.paymentIntents.create = async (...args) => {
    const result = await create(...args);
    await f.service.ingest(f.installation, f.kiosk, {eventId: 'return-during-001', type: 'return', stationId: 'US8001', provisionId: 'id-test', vendor: 'lita',
      occurredAt: new Date(Date.parse(e.occurredAt) + 600000).toISOString(), chargerId: e.chargerId, board: 1, slot: 2});
    const doc = [...f.db.rows.entries()].find(([, v]) => v.event?.eventId === 'return-during-001');
    await f.service.processReturn({id: doc[0].split('/')[1], ...doc[1]}); return result;
  };
  f.advance(8 * 86400000); await f.service.tick(); await f.service.tick();
  assert.equal(f.calls.filter(c => c[0] === 'overage').length, 1);
  assert.equal(f.calls.filter(c => c[0] === 'refund')[0][1].amount, 2800);
  assert.equal(f.db.rows.get('rentals/pi_paid').finalPaymentIntentId, 'pi_final');
});

test('missing heartbeats mark the local station offline without erasing slots or locks', async () => {
  const f = fixture(); f.kiosk.modules[0].slots[1].locked = true;
  await f.service.ingest(f.installation, f.kiosk, {eventId: 'heartbeat-presence-001', type: 'heartbeat', stationId: 'US8001', provisionId: 'id-test', vendor: 'lita',
    occurredAt: new Date(f.clock()).toISOString(), online: true, modules: [{position: 1, slots: [{position: 1, present: true, chargerId: 'LC001AB', batteryLevel: 90}, {position: 2, present: false}]}]});
  assert.equal(f.db.rows.get('kiosks/id-test').count, 1);
  f.advance(61000); await f.service.tick();
  const kiosk = f.db.rows.get('kiosks/id-test'); assert.equal(kiosk.online, false); assert.equal(kiosk.count, 0);
  assert.equal(kiosk.modules[0].slots[0].sn, 'LC001AB'); assert.equal(kiosk.modules[0].slots[1].locked, true);
});

test('a scoped test backend rejects live installations and other stations before writing pricing or events', async () => {
  const f = fixture('FULLPRICE', {allowedStationIds: ['US8001'], allowedStripeModes: ['test']});
  const e = await f.event();
  for (const change of [{stripeMode: 'live'}, {stationId: 'US8002'}]) {
    const installation = {...f.installation, ...change};
    await assert.rejects(f.service.configuration(installation, f.kiosk), /not enabled/);
    await assert.rejects(f.service.ingest(installation, f.kiosk, e), /not enabled/);
  }
  assert.deepEqual(f.calls, []);
  assert.equal([...f.db.rows.keys()].filter(k => k.startsWith('localStationEvents/')).length, 0);
});
test('the test worker leaves live and other-station rentals, failed reports and presence untouched', async () => {
  for (const change of [{stripeMode: 'live'}, {rentalStationid: 'US8002'}]) {
    const f = fixture('FULLPRICE', {allowedStationIds: ['US8001'], allowedStripeModes: ['test']});
    const e = await f.event();
    await f.service.ingest(f.installation, f.kiosk, e);
    Object.assign(f.db.rows.get('rentals/pi_paid'), change);
    const before = structuredClone(f.db.rows.get('rentals/pi_paid'));
    f.advance(8 * 86400000);
    const stationId = change.rentalStationid || 'US8001';
    f.db.rows.set('localStationEvents/failed-outside', {event: {...e, stationId, type: 'failed'},
      state: 'pending', stripeMode: change.stripeMode || 'test', pricing: {}});
    f.db.rows.set('kiosks/id-other', {stationid: 'US8002', online: true});
    f.db.rows.set('localStationPresence/id-other', {observedAt: e.occurredAt, dueAt: new Date(0)});
    await f.service.tick();
    assert.deepEqual(f.calls, []);
    assert.deepEqual(f.db.rows.get('rentals/pi_paid'), before);
    assert.equal(f.db.rows.get('localStationEvents/failed-outside').cleanupStartedAt, undefined);
    assert.equal(f.db.rows.get('kiosks/id-other').online, true);
    assert.equal(f.db.rows.has('localStationPresence/id-other'), true);
  }
});

// Free mode must be authorized by the historical server snapshot, never network loss.
function freeFixture() {
  const f = fixture('FULLPRICE', {getStripeClient: () => { throw new Error('Free rental attempted Stripe access'); }});
  f.kiosk.pricing.offline = true;
  f.freeEvent = overrides => f.event({paymentIntentId: undefined, paymentMode: 'offline', ...overrides});
  return f;
}
test('EVENT - COMP takes a card, displays Event Simple rates, then releases the hold without charging', async () => {
  const f = fixture('INITIALPRICE');
  Object.assign(f.kiosk.pricing, {text: 'EVENT - COMP', offline: true, cardCheckout: false,
    phoneCheckout: true, stripeOfflinePayments: true, buyprice: 55, dailyprice: 55, authamount: 1,
    overdue: 1, rate: [{time: 1440, price: 0}]});
  const configuration = await f.service.configuration(f.installation, f.kiosk);
  assert.equal(configuration.pricing.planCode, 'EVENT_SIMPLE');
  assert.equal(configuration.pricing.billingPlanCode, 'EVENT_COMP');
  assert.deepEqual(configuration.checkoutMethods, ['card']);
  assert.equal(configuration.pricing.paymentAmountCents, 100);
  assert.equal(configuration.pricing.pricingSnapshot.buyprice, 55);
  assert.equal(configuration.pricing.pricingSnapshot.dailyprice, 55);
  assert.match(configuration.pricing.pricingLines[2], /\$55.00 if not returned/);
  assert.equal(configuration.pricing.stripeOfflinePayments, false);
  const e = await f.event({pricingVersion: configuration.pricingVersion});
  await f.service.ingest(f.installation, f.kiosk, e);
  assert.equal(f.db.rows.get('rentals/pi_paid').paymentIntentId, 'pi_paid');
  f.advance(2 * 86400000);
  await f.service.tick();
  const rental = f.db.rows.get('rentals/pi_paid');
  assert.equal(rental.status, 'rented');
  assert.equal(rental.totalCharged, 0);
  assert.equal(rental.paymentResolution, 'released');
  assert.equal(f.db.rows.has('localStationBillingJobs/pi_paid'), false);
  assert.deepEqual(f.calls.map(call => call[0]), ['cancel']);
});
test('EVENT - COMP also releases a full-price card hold after a late return', async () => {
  const f = fixture('FULLPRICE');
  Object.assign(f.kiosk.pricing, {text: 'EVENT - COMP', overdue: 1, buyprice: 55,
    dailyprice: 55, rate: [{time: 1440, price: 0}]});
  const e = await f.event();
  await f.service.ingest(f.installation, f.kiosk, e);
  f.advance(2 * 86400000);
  const returned = returnEvent(f, e);
  await f.service.ingest(f.installation, f.kiosk, returned);
  await f.service.tick();
  const rental = f.db.rows.get('rentals/pi_paid');
  assert.equal(rental.status, 'returned');
  assert.equal(rental.returnTime, returned.occurredAt);
  assert.equal(rental.totalCharged, 0);
  assert.equal(rental.returnedAfterPurchaseCutoff, false);
  assert.deepEqual(f.calls.map(call => call[0]), ['cancel']);
});
test('explicit offline boolean yields a zero offer even with no paid rate configured', async () => {
  const f = freeFixture(); delete f.kiosk.pricing.buyprice; delete f.kiosk.pricing.rate;
  const c = await f.service.configuration(f.installation, f.kiosk);
  assert.equal(c.pricing.paymentAmountCents, 0); assert.equal(c.pricing.gatewayOption, 'OFFLINE');
  assert.equal(c.pricing.pricingSnapshot.buyprice, 0);
  for (const flag of [false, undefined, 'true', 1]) {
    const paid = fixture(); paid.kiosk.pricing.offline = flag;
    assert.equal((await paid.service.configuration(paid.installation, paid.kiosk)).pricing.offline, false);
  }
});
test('free rental uploads once after offline flag is turned off and never gets a billing job', async () => {
  const f = freeFixture(), event = await f.freeEvent();
  f.kiosk.pricing.offline = false; await f.service.configuration(f.installation, f.kiosk);
  await Promise.all([f.service.ingest(f.installation, f.kiosk, event), f.service.ingest(f.installation, f.kiosk, event)]);
  await f.service.ingest(f.installation, f.kiosk, event);
  const entries = [...f.db.rows].filter(([key]) => key.startsWith('rentals/'));
  assert.equal(entries.length, 1); const [key, rental] = entries[0];
  assert.ok(key.startsWith('rentals/free_')); assert.equal(rental.amountCents, 0);
  assert.equal(rental.totalCharged, 0); assert.equal(rental.paymentIntentId, null); assert.equal(rental.gateway, 'NONE');
  assert.equal(rental.paymentMode, 'offline'); assert.equal(rental.status, 'rented');
  assert.equal(physicalVendProven(rental), true);
  assert.equal([...f.db.rows.keys()].some(k => k.startsWith('localStationBillingJobs/')), false);
  // Even a mistakenly queued financial job cannot call Stripe or mark it purchased.
  const rentalId = key.slice(8); f.db.rows.set('localStationBillingJobs/' + rentalId, {rentalId, dueAt: new Date(0)});
  f.advance(90 * 86400000); await f.service.tick(); await f.service.settle(rentalId);
  assert.equal(f.db.rows.get(key).status, 'rented'); assert.equal(f.db.rows.has('localStationBillingJobs/' + rentalId), false);
});
test('paid snapshot cannot be bypassed by claiming offline and free snapshots cannot contain a payment', async () => {
  const paid = fixture(), e = await paid.event({paymentIntentId: undefined, paymentMode: 'offline'});
  await assert.rejects(paid.service.ingest(paid.installation, paid.kiosk, e), /requires payment/);
  const f = freeFixture(), free = await f.freeEvent({paymentIntentId: 'pi_bad'});
  await assert.rejects(f.service.ingest(f.installation, f.kiosk, free), /must not contain/);
  const missing = await f.freeEvent({paymentMode: undefined});
  await assert.rejects(f.service.ingest(f.installation, f.kiosk, missing), /must not contain/);
  const badProof = await f.freeEvent({proof: 'ack_only'});
  await assert.rejects(f.service.ingest(f.installation, f.kiosk, badProof), /proof/);
});
test('free return received before its exact rental does not close an older loan and later completes for zero', async () => {
  const f = freeFixture(), first = await f.freeEvent();
  await f.service.ingest(f.installation, f.kiosk, first); f.advance(1000);
  const second = await f.freeEvent({eventId: 'rental-event-002', transactionId: 'transaction-002'}); f.advance(2000);
  const returned = {eventId: 'return-event-free', type: 'return', stationId: 'US8001', provisionId: 'id-test', vendor: 'lita',
    chargerId: second.chargerId, rentalTransactionId: second.transactionId, board: 1, slot: 2, occurredAt: new Date(f.clock()).toISOString()};
  await f.service.ingest(f.installation, f.kiosk, returned); await f.service.tick();
  assert.equal([...f.db.rows.values()].filter(r => r.localTransactionId === first.transactionId)[0].returnTime, undefined);
  await f.service.ingest(f.installation, f.kiosk, second); await f.service.tick(); await f.service.tick();
  const rental = [...f.db.rows.values()].find(r => r.localTransactionId === second.transactionId);
  assert.equal(rental.returnTime, returned.occurredAt); assert.equal(rental.rentalTime, second.occurredAt);
  assert.equal(rental.status, 'returned'); assert.equal(rental.localSettlement.targetCents, 0); assert.equal(rental.totalCharged, 0);
  assert.equal([...f.db.rows.keys()].some(k => k.startsWith('localStationBillingJobs/')), false);
});
test('free failed and uncertain motor outcomes never invoke Stripe cleanup', async () => {
  for (const type of ['failed', 'uncertain']) {
    const f = freeFixture(), e = await f.freeEvent({type});
    await f.service.ingest(f.installation, f.kiosk, e); await f.service.tick(); await f.service.tick();
    const doc = [...f.db.rows.entries()].find(([key]) => key.startsWith('localStationEvents/'))[1];
    assert.equal(doc.state, type === 'failed' ? 'completed' : 'verification_pending');
    assert.equal([...f.db.rows.keys()].some(k => k.startsWith('rentals/')), false);
  }
});

function paidOfflineFixture(option = 'FULLPRICE', scope = {}) {
  const f = fixture(option, scope);
  f.kiosk.pricing.stripeOfflinePayments = true;
  f.offlineEvent = async overrides => {
    const event = await f.event({paymentIntentId: undefined, paymentMode: 'paid', stripeOffline: true, ...overrides});
    f.intents.delete(undefined);
    return event;
  };
  f.forward = (event, status = option === 'FULLPRICE' ? 'requires_capture' : 'succeeded') => {
    f.intents.set('pi_forwarded', {id: 'pi_forwarded', amount: option === 'FULLPRICE' ? 3000 : 200, currency: 'usd', livemode: false,
      capture_method: option === 'FULLPRICE' ? 'manual' : 'automatic', status,
      amount_received: status === 'succeeded' ? 200 : 0,
      amount_capturable: status === 'requires_capture' ? 3000 : 0,
      metadata: {chargerent_local_transaction: event.transactionId, chargerent_station_id: event.stationId,
        chargerent_provision_id: event.provisionId, chargerent_pricing_version: event.pricingVersion},
      latest_charge: {id: 'ch_forwarded', payment_intent: 'pi_forwarded', currency: 'usd', amount: option === 'FULLPRICE' ? 3000 : 200,
        amount_captured: status === 'succeeded' ? 200 : 0, amount_refunded: 0, captured: status === 'succeeded', paid: true,
        payment_method_details: {card_present: {generated_card: 'pm_saved', last4: '4242', brand: 'visa', offline: {type: 'deferred'}}}}});
  };
  f.rental = () => [...f.db.rows.entries()].find(([key]) => key.startsWith('rentals/'));
  return f;
}
test('paid offline is opt-in, preserves paid amounts and is separate from free pricing', async () => {
  for (const flag of [undefined, false, 'true', 1]) {
    const f = fixture(); f.kiosk.pricing.stripeOfflinePayments = flag;
    const config = await f.service.configuration(f.installation, f.kiosk);
    assert.equal(config.pricing.stripeOfflinePayments, false);
    const e = await f.event({stripeOffline: true, paymentIntentId: undefined});
    await assert.rejects(f.service.ingest(f.installation, f.kiosk, e), /does not allow/);
  }
  const f = paidOfflineFixture(), config = await f.service.configuration(f.installation, f.kiosk);
  assert.equal(config.pricing.paymentAmountCents, 3000);
  assert.equal(config.pricing.stripeOfflineMaxTransactionCents, 10000);
  assert.equal(config.pricing.stripeOfflineMaxPendingCents, 50000);
  f.kiosk.pricing.offline = true;
  assert.equal((await f.service.configuration(f.installation, f.kiosk)).pricing.stripeOfflinePayments, false);
});
test('offline rental and exact return persist before Stripe forwarding, then capture once with the Stripe ID', async () => {
  const f = paidOfflineFixture(), e = await f.offlineEvent();
  await f.service.ingest(f.installation, f.kiosk, e); await f.service.ingest(f.installation, f.kiosk, e);
  const [key, original] = f.rental();
  assert.ok(key.startsWith('rentals/local_')); assert.equal(original.paymentResolution, 'pending');
  assert.equal(original.paymentIntentId, null); assert.equal(original.gateway, 'STRIPE');
  assert.equal(physicalVendProven(original), true); assert.equal(original.totalCharged, undefined);
  await f.service.tick(); assert.deepEqual(f.calls, []);
  f.advance(600000);
  await f.service.ingest(f.installation, f.kiosk, {eventId: 'offline-return-001', type: 'return', stationId: e.stationId,
    provisionId: e.provisionId, vendor: e.vendor, chargerId: e.chargerId, rentalTransactionId: e.transactionId,
    board: 1, slot: 2, occurredAt: new Date(f.clock()).toISOString()});
  await f.service.tick(); assert.equal(f.db.rows.get(key).status, 'returned');
  assert.equal(f.db.rows.get(key).localSettlement.state, 'awaiting_forwarding'); assert.deepEqual(f.calls, []);
  f.forward(e);
  await f.service.forwardedPayment(f.installation, {transactionId: e.transactionId, paymentIntentId: 'pi_forwarded'});
  await f.service.tick(); await f.service.tick();
  assert.equal(f.db.rows.get(key).localSettlement.state, 'completed');
  assert.equal(f.db.rows.get(key).paymentIntentId, 'pi_forwarded');
  assert.equal(f.calls.length, 1); assert.equal(f.calls[0][0], 'capture'); assert.equal(f.calls[0][1], 'pi_forwarded');
  assert.equal(f.calls[0][2].amount_to_capture, 200);
  assert.equal(f.calls[0][2].statement_descriptor_suffix, e.transactionId.slice(-10).toUpperCase());
  assert.equal(f.intents.get('pi_forwarded').description, `Chargerent US8001 rental - Ref ${e.transactionId.slice(-10).toUpperCase()}`);
  assert.equal(f.db.rows.get(key).localTransactionId, original.localTransactionId);
  assert.equal(f.db.rows.get(key).transactionid, original.transactionid);
  assert.equal([...f.db.rows.keys()].filter(k => k.startsWith('rentals/')).length, 1);
});
test('late offline decline preserves physical rental and return without retrying a new payment', async () => {
  const f = paidOfflineFixture(), e = await f.offlineEvent(); await f.service.ingest(f.installation, f.kiosk, e);
  f.forward(e, 'requires_payment_method'); await f.service.tick();
  const [key, rental] = f.rental(); assert.equal(rental.paymentResolution, 'declined');
  assert.equal(rental.localSettlement.state, 'payment_failed'); assert.equal(rental.totalCharged, undefined);
  f.advance(600000);
  await f.service.ingest(f.installation, f.kiosk, {eventId: 'declined-return-001', type: 'return', stationId: e.stationId,
    provisionId: e.provisionId, vendor: e.vendor, chargerId: e.chargerId, rentalTransactionId: e.transactionId,
    board: 1, slot: 2, occurredAt: new Date(f.clock()).toISOString()});
  await f.service.tick(); f.advance(8 * 86400000); await f.service.tick();
  assert.equal(f.db.rows.get(key).status, 'returned'); assert.equal(f.db.rows.get(key).paymentResolution, 'declined');
  assert.equal([...f.db.rows.keys()].some(k => k.startsWith('localStationBillingJobs/')), false);
  assert.deepEqual(f.calls, []);
});
test('turning paid offline off does not invalidate an already collected immutable rental', async () => {
  const f = paidOfflineFixture(), e = await f.offlineEvent();
  f.kiosk.pricing.stripeOfflinePayments = false; await f.service.configuration(f.installation, f.kiosk);
  await f.service.ingest(f.installation, f.kiosk, e); f.forward(e); await f.service.tick();
  assert.equal(f.rental()[1].paymentResolution, 'authorized');
  assert.equal(f.rental()[1].localSettlement.state, 'awaiting_return'); assert.deepEqual(f.calls, []);
});
test('offline forwarding retries delayed upload and enforces exact metadata, amount and account mode', async () => {
  const f = paidOfflineFixture(), e = await f.offlineEvent(); f.forward(e);
  const request = {transactionId: e.transactionId, paymentIntentId: 'pi_forwarded'};
  await assert.rejects(f.service.forwardedPayment(f.installation, request), /observation first/);
  await f.service.ingest(f.installation, f.kiosk, e);
  for (const change of [{amount: 1}, {livemode: true}, {metadata: {chargerent_local_transaction: 'other'}}]) {
    const original = structuredClone(f.intents.get('pi_forwarded')); Object.assign(f.intents.get('pi_forwarded'), change);
    await assert.rejects(f.service.forwardedPayment(f.installation, request), /does not match/);
    assert.equal(f.rental()[1].paymentResolution, 'pending'); f.intents.set('pi_forwarded', original);
  }
  await f.service.forwardedPayment(f.installation, request); await f.service.forwardedPayment(f.installation, request);
  assert.equal(f.rental()[1].paymentResolution, 'authorized'); assert.deepEqual(f.calls, []);
});
test('offline processing and missing intents stay pending; ambiguous payments require inspection', async () => {
  const f = paidOfflineFixture(), e = await f.offlineEvent(); await f.service.ingest(f.installation, f.kiosk, e);
  await f.service.tick(); f.forward(e, 'processing'); f.advance(60000); await f.service.tick();
  assert.equal(f.rental()[1].paymentResolution, 'pending'); assert.deepEqual(f.calls, []);
  f.intents.set('pi_duplicate', {...f.intents.get('pi_forwarded'), id: 'pi_duplicate'});
  // Search ambiguity is tested before an ID has been bound.
  const [key] = f.rental(); f.db.rows.get(key).paymentIntentId = null;
  f.advance(60000); await f.service.tick();
  assert.equal(f.db.rows.get(key).localSettlement.state, 'verification_pending'); assert.deepEqual(f.calls, []);
});
test('offline initial payment still settles overage with the stable local rental identity', async () => {
  const f = paidOfflineFixture('INITIALPRICE'), e = await f.offlineEvent();
  await f.service.ingest(f.installation, f.kiosk, e); f.forward(e); await f.service.tick();
  const [key] = f.rental(); f.advance(8 * 86400000); await f.service.tick(); await f.service.tick();
  assert.equal(f.db.rows.get(key).localSettlement.state, 'completed');
  assert.equal(f.calls.filter(c => c[0] === 'overage').length, 1);
  assert.equal(f.calls[0][1].metadata.chargerent_rental, key.slice(8));
});
test('offline transaction exceeding its authorized price cap cannot become a rental', async () => {
  const f = paidOfflineFixture(); f.kiosk.pricing.stripeOfflineMaxPayment = 20;
  const e = await f.offlineEvent(); await assert.rejects(f.service.ingest(f.installation, f.kiosk, e), /does not allow/);
  assert.equal(f.rental(), undefined);
});
test('offline signed receipts expose pending or declined payment independently of physical return', async () => {
  const {projectReceipt} = require('./rentalReceipt');
  const f = paidOfflineFixture(), e = await f.offlineEvent(); await f.service.ingest(f.installation, f.kiosk, e);
  let [key, rental] = f.rental();
  let receipt = projectReceipt({rental, rentalId: key.slice(8)});
  assert.equal(receipt.payment.state, 'pending'); assert.equal(receipt.payment.collectedOffline, true);
  assert.equal(receipt.payment.finalChargeCents, null);
  f.forward(e, 'requires_payment_method'); await f.service.tick();
  [key, rental] = f.rental(); rental.returnTime = new Date(f.clock()).toISOString(); rental.status = 'returned';
  receipt = projectReceipt({rental, rentalId: key.slice(8)});
  assert.equal(receipt.status, 'returned'); assert.equal(receipt.payment.state, 'declined');
  assert.equal(receipt.payment.finalChargeCents, null);
});

test('failed checkout status follows exact cancellation and stays pending until cleanup completes', async () => {
  const f = fixture(), e = await f.event({type: 'failed', attempts: []});
  await f.service.ingest(f.installation, f.kiosk, e);
  assert.equal((await f.service.failedCheckoutStatus(f.installation, e.eventId)).money, 'pending');
  assert.deepEqual(f.calls, []);
  await f.service.tick();
  assert.deepEqual(await f.service.failedCheckoutStatus(f.installation, e.eventId), {
    ack: e.eventId, transactionId: e.transactionId, state: 'completed', paymentIntentId: e.paymentIntentId, money: 'voided',
  });
  assert.equal(f.calls.length, 1);
  assert.equal(f.db.rows.has('rentals/pi_paid'), false);
});
test('failed checkout status requires confirmed full refund and never treats an accepted payment as settled', async () => {
  const f = fixture('INITIALPRICE'), e = await f.event({type: 'failed', attempts: [{status: 'failed'}]});
  await f.service.ingest(f.installation, f.kiosk, e); await f.service.tick();
  assert.equal((await f.service.failedCheckoutStatus(f.installation, e.eventId)).money, 'pending');
  const pi = f.intents.get(e.paymentIntentId); pi.amount_received = 200;
  Object.assign(pi.latest_charge, {refunded: true, amount_refunded: 100});
  assert.equal((await f.service.failedCheckoutStatus(f.installation, e.eventId)).money, 'pending');
  pi.latest_charge.amount_refunded = 200;
  assert.equal((await f.service.failedCheckoutStatus(f.installation, e.eventId)).money, 'refunded');
  assert.equal(f.calls.length, 1);
});
test('failed checkout status cannot cross installation, station, mode, event type, or payment metadata', async () => {
  const f = fixture(), e = await f.event({type: 'failed', attempts: []});
  await f.service.ingest(f.installation, f.kiosk, e); await f.service.tick();
  for (const patch of [{id: 'b'.repeat(64)}, {stationId: 'USOTHER'}, {provisionId: 'id-other'}, {stripeMode: 'live'}, {stripeAccountCountry: 'CA'}])
    await assert.rejects(f.service.failedCheckoutStatus({...f.installation, ...patch}, e.eventId));
  await assert.rejects(f.service.failedCheckoutStatus(f.installation, 'missing-event'));
  f.intents.get(e.paymentIntentId).metadata.chargerent_local_transaction = 'another-transaction';
  await assert.rejects(f.service.failedCheckoutStatus(f.installation, e.eventId), /does not match/);
  const rental = fixture(), re = await rental.event(); await rental.service.ingest(rental.installation, rental.kiosk, re);
  await assert.rejects(rental.service.failedCheckoutStatus(rental.installation, re.eventId));
});
test('failed checkout status never unlocks an ambiguous motor attempt, deferred card, or payment owned by a rental', async () => {
  for (const status of ['pending', 'uncertain', 'succeeded']) {
    const f = fixture(), e = await f.event({type: 'failed', attempts: [{status}]});
    await f.service.ingest(f.installation, f.kiosk, e); await f.service.tick();
    assert.equal((await f.service.failedCheckoutStatus(f.installation, e.eventId)).money, 'pending');
  }
  const f = fixture(), e = await f.event({type: 'failed', attempts: []});
  await f.service.ingest(f.installation, f.kiosk, e); await f.service.tick();
  f.db.rows.set('rentals/pi_paid', {paymentIntentId: e.paymentIntentId});
  assert.equal((await f.service.failedCheckoutStatus(f.installation, e.eventId)).money, 'pending');
});

async function missingPaymentFixture() {
  const f = fixture(), e = await f.event({type: 'failed', attempts: [], stripeOffline: false, paymentIntentId: undefined});
  delete e.paymentIntentId; f.intents.clear(); await f.service.ingest(f.installation, f.kiosk, e);
  const report = overrides => ({eventId: e.eventId, transactionId: e.transactionId, observedAt: new Date(f.clock()).toISOString(),
    createdAt: e.occurredAt, phase: 'failed', paymentCreation: 'unknown', cardProcessingStarted: false, stripeOffline: false,
    offlinePaymentsCount: 0, forwardedPaymentsCount: 0, paymentWorkActive: false, localPaymentPresent: false,
    dispatchStarted: false, attemptsCount: 0, appVersion: '0.9.50-hosted',
    failure: {stage: 'payment_creation', code: 'CONNECTION_TOKEN_PROVIDER_ERROR', category: 'dns',
      message: 'Unable to connect', causes: [{type: 'UnknownHostException', message: 'Unable to resolve host'}], at: e.occurredAt}, ...overrides});
  return {...f, e, report, saved: () => [...f.db.rows.entries()].find(([key, value]) => key.startsWith('localStationEvents/') && value.event.eventId === e.eventId)};
}
test('legacy no-PI checkout uploads its saved failure and recovers only after spaced complete Stripe list checks', async () => {
  const f = await missingPaymentFixture(), before = structuredClone(f.saved()[1]);
  // This is the expired US8008 shape. Old immutable input must remain byte-for-byte intact.
  await f.service.tick(); f.advance(25 * 3600000); await f.service.tick();
  assert.equal(f.saved()[1].state, 'verification_pending');
  const first = await f.service.reportCheckoutDiagnostics(f.installation, f.e.eventId, f.report());
  assert.equal(first.money, 'pending');
  f.advance(60000); await f.service.reportCheckoutDiagnostics(f.installation, f.e.eventId, f.report());
  assert.equal((await f.service.failedCheckoutStatus(f.installation, f.e.eventId)).money, 'pending');
  f.advance(60000); const last = await f.service.reportCheckoutDiagnostics(f.installation, f.e.eventId, f.report());
  assert.equal(last.money, 'not_created'); assert.equal(last.state, 'completed'); assert.equal(last.paymentIntentId, undefined);
  assert.equal(last.paymentResolution.kind, 'payment_not_created'); assert.equal(last.paymentResolution.transactionId, f.e.transactionId);
  const saved = f.saved()[1]; assert.deepEqual(saved.event, before.event); assert.equal(saved.fingerprint, before.fingerprint);
  assert.equal(saved.diagnostics.failure.code, 'CONNECTION_TOKEN_PROVIDER_ERROR');
  assert.deepEqual(f.calls, []);
  const activity = [...f.db.rows.values()].filter(v => v.source === 'backend');
  assert.ok(activity.some(v => v.details.localState === 'payment_not_created'));
  assert.ok(activity.some(v => v.details.failure?.causes?.[0]?.type === 'UnknownHostException'));
});
test('an unindexed payment is discovered through complete list and canceled instead of falsely claiming absence', async () => {
  const f = await missingPaymentFixture(), other = await f.event({eventId: f.e.eventId, transactionId: f.e.transactionId, type: 'failed', attempts: []});
  f.stripe.paymentIntents.search = async () => ({data: [], has_more: false});
  f.intents.get(other.paymentIntentId).status = 'requires_payment_method';
  const response = await f.service.reportCheckoutDiagnostics(f.installation, f.e.eventId, f.report());
  assert.equal(response.money, 'voided'); assert.equal(response.paymentIntentId, 'pi_paid');
  assert.deepEqual(f.calls.map(c => c[0]), ['cancel']);
});
test('missing payment recovery blocks unsafe, unknown, stale or cross-checkout diagnostic evidence', async () => {
  const variants = [{offlinePaymentsCount: 1}, {offlinePaymentsCount: -1}, {forwardedPaymentsCount: 1}, {paymentWorkActive: true},
    {localPaymentPresent: true}, {dispatchStarted: true}, {attemptsCount: 1}, {cardProcessingStarted: true}, {stripeOffline: true},
    {paymentCreation: 'created'}, {phase: 'dispensing'}, {failure: {stage: 'dispense', code: 'UNKNOWN'}}, {createdAt: null}];
  for (const change of variants) {
    const f = await missingPaymentFixture();
    await f.service.reportCheckoutDiagnostics(f.installation, f.e.eventId, f.report(change));
    f.advance(120000); await f.service.reportCheckoutDiagnostics(f.installation, f.e.eventId, f.report(change));
    assert.equal((await f.service.failedCheckoutStatus(f.installation, f.e.eventId)).money, 'pending', JSON.stringify(change));
    assert.deepEqual(f.calls, []);
  }
  const f = await missingPaymentFixture();
  await assert.rejects(f.service.reportCheckoutDiagnostics(f.installation, f.e.eventId, f.report({transactionId: 'wrong-transaction'})), {code: 'not-found'});
  await assert.rejects(f.service.reportCheckoutDiagnostics(f.installation, f.e.eventId, f.report({observedAt: new Date(f.clock()-121000).toISOString()})), {code: 'diagnostics'});
});
test('truncated Stripe scans, multiple or misbound payments cannot certify payment absence', async () => {
  for (const kind of ['truncated', 'multiple', 'wrong-station']) {
    const f = await missingPaymentFixture();
    if (kind === 'truncated') f.stripe.paymentIntents.list = async () => ({data: [{id: 'pi_cursor', metadata: {}}], has_more: true});
    else {
      await f.event({type: 'failed', attempts: []});
      if (kind === 'multiple') f.intents.set('pi_second', {...f.intents.get('pi_paid'), id: 'pi_second'});
      else f.intents.get('pi_paid').metadata.chargerent_station_id = 'US8009';
    }
    if (kind === 'wrong-station') await assert.rejects(f.service.reportCheckoutDiagnostics(f.installation, f.e.eventId, f.report()), {code: 'payment-mismatch'});
    else await f.service.reportCheckoutDiagnostics(f.installation, f.e.eventId, f.report());
    f.advance(120000);
    assert.equal((await f.service.failedCheckoutStatus(f.installation, f.e.eventId)).money, 'pending', kind);
    assert.deepEqual(f.calls, []);
  }
});
test('absence proof needs fresh station evidence at each check, and original motor ambiguity stays blocked', async () => {
  const f = await missingPaymentFixture(); await f.service.reportCheckoutDiagnostics(f.installation, f.e.eventId, f.report());
  f.advance(180000); await f.service.tick();
  assert.notEqual(f.saved()[1].state, 'completed');
  const [path, doc] = f.saved(); doc.event.attempts = [{status: 'uncertain'}]; f.db.rows.set(path, doc);
  await f.service.reportCheckoutDiagnostics(f.installation, f.e.eventId, f.report());
  assert.equal((await f.service.failedCheckoutStatus(f.installation, f.e.eventId)).money, 'pending');
});

test('a confirmed re-rental closes the missed older rental for its frozen minimum price and tax once', async () => {
  const f = fixture();
  f.kiosk.pricing.rate = [{time: 1, price: 2}, {time: 1440, price: 6}];
  f.kiosk.pricing.taxrate = 10;
  const old = await f.event(); await f.service.ingest(f.installation, f.kiosk, old);
  f.advance(2 * 3600000);
  f.kiosk.pricing.rate = [{time: 1440, price: 9}]; f.kiosk.pricing.taxrate = 20;
  const next = await f.event({eventId: 'rerental-event-002', transactionId: 'transaction-002', paymentIntentId: 'pi_next'});
  await f.service.ingest(f.installation, f.kiosk, next); await f.service.tick();
  const recovered = f.db.rows.get('rentals/pi_paid');
  assert.equal(recovered.status, 'returned'); assert.equal(recovered.returnTime, next.occurredAt);
  assert.equal(recovered.returnTimeEstimated, true); assert.equal(recovered.returnRecovery.nextRentalId, 'pi_next');
  assert.equal(recovered.localSettlement.targetCents, 220);
  assert.equal(f.db.rows.get('rentals/pi_next').status, 'rented');
  await f.service.ingest(f.installation, f.kiosk, next); await f.service.tick();
  assert.equal(f.calls.filter(c => c[0] === 'capture').length, 1);
  assert.equal(f.calls[0][2].amount_to_capture, 220);
});

test('re-rental recovery closes every older open loan and follows physical times when uploads arrive backwards', async () => {
  const f = fixture(), first = await f.event(); f.advance(3600000);
  const second = await f.event({eventId: 'rerental-event-002', transactionId: 'transaction-002', paymentIntentId: 'pi_second'});
  f.advance(3600000);
  const third = await f.event({eventId: 'rerental-event-003', transactionId: 'transaction-003', paymentIntentId: 'pi_third'});
  await f.service.ingest(f.installation, f.kiosk, third); await f.service.tick();
  await f.service.ingest(f.installation, f.kiosk, second);
  await f.service.ingest(f.installation, f.kiosk, first); await f.service.tick();
  assert.equal(f.db.rows.get('rentals/pi_paid').returnTime, second.occurredAt);
  assert.equal(f.db.rows.get('rentals/pi_second').returnTime, third.occurredAt);
  assert.equal(f.db.rows.get('rentals/pi_third').returnTime, undefined);
  assert.equal(f.calls.filter(c => c[0] === 'capture').length, 2);
});

test('failed or uncertain dispatch and a simultaneous rental cannot recover an older rental', async () => {
  for (const type of ['failed', 'uncertain', 'rental']) {
    const f = fixture(), old = await f.event(); await f.service.ingest(f.installation, f.kiosk, old);
    if (type !== 'rental') f.advance(3600000);
    const next = await f.event({type, eventId: 'rerental-event-002', transactionId: 'transaction-002', paymentIntentId: 'pi_next'});
    await f.service.ingest(f.installation, f.kiosk, next); await f.service.tick();
    assert.equal(f.db.rows.get('rentals/pi_paid').returnTime, undefined, type);
    assert.equal(f.calls.some(c => c[0] === 'capture' && c[1] === 'pi_paid'), false, type);
  }
});

test('re-rental recovery preserves billing-owner, serial, vendor, environment and deployment boundaries', async () => {
  const f = fixture(), old = await f.event(); await f.service.ingest(f.installation, f.kiosk, old);
  const original = structuredClone(f.db.rows.get('rentals/pi_paid'));
  const changes = [{billingOwner: 'amazon_v2'}, {stripeMode: 'live'}, {stripeAccountCountry: 'FR'},
    {transport: 'besiter'}, {chargerid: 'OTHER-SERIAL'}, {vendState: 'uncertain'}, {rentalStationid: 'OUTSIDE'}];
  for (const [index, change] of changes.entries()) f.db.rows.set(`rentals/foreign-${index}`, {...original, ...change});
  const scoped = createLocalStationBackend({db: f.db, getStripeClient: () => f.stripe, now: f.clock,
    allowedStationIds: ['US8001'], allowedStripeModes: ['test']});
  f.advance(3600000);
  const next = await f.event({eventId: 'rerental-event-002', transactionId: 'transaction-002', paymentIntentId: 'pi_next'});
  await scoped.ingest(f.installation, f.kiosk, next); await scoped.tick();
  assert.equal(f.db.rows.get('rentals/pi_paid').status, 'returned');
  changes.forEach((_, i) => assert.equal(f.db.rows.get(`rentals/foreign-${i}`).returnTime, undefined));
});

test('a later real return replaces the inferred timestamp without increasing the recovered minimum charge', async () => {
  const f = fixture(); f.kiosk.pricing.rate = [{time: 1, price: 2}, {time: 1440, price: 6}];
  const old = await f.event(); await f.service.ingest(f.installation, f.kiosk, old);
  f.advance(2 * 3600000);
  const next = await f.event({eventId: 'rerental-event-002', transactionId: 'transaction-002', paymentIntentId: 'pi_next'});
  await f.service.ingest(f.installation, f.kiosk, next); await f.service.tick();
  const returned = {eventId: 'real-return-old-001', type: 'return', stationId: old.stationId, provisionId: old.provisionId,
    vendor: old.vendor, chargerId: old.chargerId, rentalTransactionId: old.transactionId, board: 1, slot: 2,
    occurredAt: new Date(Date.parse(old.occurredAt) + 3600000).toISOString()};
  await f.service.ingest(f.installation, f.kiosk, returned); await f.service.tick();
  const r = f.db.rows.get('rentals/pi_paid');
  assert.equal(r.returnTime, returned.occurredAt); assert.equal(r.returnTimeEstimated, false);
  assert.equal(r.localSettlement.targetCents, 200); assert.equal(r.totalCharged, 2);
  assert.equal(f.calls.filter(c => c[0] === 'capture').length, 1);
});

test('re-rental recovery refunds an already collected overdue purchase down to the original minimum', async () => {
  for (const option of ['FULLPRICE', 'INITIALPRICE']) {
    const f = fixture(option), old = await f.event(); await f.service.ingest(f.installation, f.kiosk, old);
    f.advance(8 * 86400000); await f.service.tick();
    assert.equal(f.db.rows.get('rentals/pi_paid').status, 'purchased');
    const next = await f.event({eventId: 'rerental-event-002', transactionId: 'transaction-002', paymentIntentId: 'pi_next'});
    await f.service.ingest(f.installation, f.kiosk, next); await f.service.tick(); await f.service.tick();
    const r = f.db.rows.get('rentals/pi_paid');
    assert.equal(r.status, 'returned'); assert.equal(r.localSettlement.targetCents, 200);
    assert.equal(r.totalCharged, 2); assert.equal(r.totalRefunded, 28);
    assert.equal(f.calls.filter(c => c[0] === 'refund').length, 1);
  }
});

test('a zero-minimum Event Simple re-rental releases the authorization and free mode never calls Stripe', async () => {
  const f = fixture(); f.kiosk.pricing = {...f.kiosk.pricing, text: 'EVENT - SIMPLE', rate: [{time: 1440, price: 0}]};
  const old = await f.event(); await f.service.ingest(f.installation, f.kiosk, old); f.advance(3600000);
  const next = await f.event({eventId: 'rerental-event-002', transactionId: 'transaction-002', paymentIntentId: 'pi_next'});
  await f.service.ingest(f.installation, f.kiosk, next); await f.service.tick();
  assert.equal(f.db.rows.get('rentals/pi_paid').localSettlement.targetCents, 0);
  assert.deepEqual(f.calls.map(c => c[0]), ['cancel']);
  const free = freeFixture(), first = await free.freeEvent();
  await free.service.ingest(free.installation, free.kiosk, first); free.advance(3600000);
  await free.service.ingest(free.installation, free.kiosk, await free.freeEvent({eventId: 'free-rerental-002', transactionId: 'transaction-002'}));
  await free.service.tick();
  const recovered = [...free.db.rows.values()].find(r => r.localTransactionId === first.transactionId);
  assert.equal(recovered.status, 'returned'); assert.equal(recovered.localSettlement.targetCents, 0);
  assert.equal([...free.db.rows.keys()].some(k => k.startsWith('localStationBillingJobs/')), false);
});

test('re-rental recovery stays queued after a failed database commit and never overwrites a real return', async () => {
  const f = fixture(), old = await f.event(); await f.service.ingest(f.installation, f.kiosk, old); f.advance(3600000);
  const next = await f.event({eventId: 'rerental-event-002', transactionId: 'transaction-002', paymentIntentId: 'pi_next'});
  await f.service.ingest(f.installation, f.kiosk, next);
  const transact = f.db.runTransaction.bind(f.db); let unavailable = true;
  f.db.runTransaction = fn => transact(tx => {
    const set = tx.set; tx.set = (ref, value) => {
      if (unavailable && ref.path === 'rentals/pi_paid' && value.returnRecovery) throw new Error('commit unavailable');
      return set(ref, value);
    }; return fn(tx);
  });
  assert.ok((await f.service.tick()).failed > 0);
  assert.equal(f.db.rows.get('rentals/pi_paid').returnTime, undefined);
  unavailable = false; await f.service.tick();
  assert.equal(f.db.rows.get('rentals/pi_paid').localSettlement.targetCents, 200);
  assert.equal(f.calls.filter(c => c[0] === 'capture').length, 1);
  const actual = fixture(), e = await actual.event(); await actual.service.ingest(actual.installation, actual.kiosk, e);
  actual.advance(60000); const realReturn = returnEvent(actual, e);
  await actual.service.ingest(actual.installation, actual.kiosk, realReturn); actual.advance(3600000);
  await actual.service.ingest(actual.installation, actual.kiosk, await actual.event({eventId: 'rerental-event-002', transactionId: 'transaction-002', paymentIntentId: 'pi_next'}));
  await actual.service.tick();
  assert.equal(actual.db.rows.get('rentals/pi_paid').returnTime, realReturn.occurredAt);
  assert.equal(actual.db.rows.get('rentals/pi_paid').returnRecovery, undefined);
});

test('a middle rental uploaded late refines the return estimate without charging the older loan again', async () => {
  const f = fixture(), first = await f.event(); await f.service.ingest(f.installation, f.kiosk, first);
  f.advance(3600000);
  const second = await f.event({eventId: 'rerental-event-002', transactionId: 'transaction-002', paymentIntentId: 'pi_second'});
  f.advance(3600000);
  const third = await f.event({eventId: 'rerental-event-003', transactionId: 'transaction-003', paymentIntentId: 'pi_third'});
  await f.service.ingest(f.installation, f.kiosk, third); await f.service.tick();
  assert.equal(f.db.rows.get('rentals/pi_paid').returnTime, third.occurredAt);
  await f.service.ingest(f.installation, f.kiosk, second); await f.service.tick();
  assert.equal(f.db.rows.get('rentals/pi_paid').returnTime, second.occurredAt);
  assert.equal(f.db.rows.get('rentals/pi_paid').returnRecovery.nextRentalId, 'pi_second');
  assert.equal(f.calls.filter(c => c[0] === 'capture' && c[1] === 'pi_paid').length, 1);
});

test('a re-rental racing overdue collection retains one final payment and refunds the excess', async () => {
  const f = fixture('INITIALPRICE'), old = await f.event(); await f.service.ingest(f.installation, f.kiosk, old);
  const create = f.stripe.paymentIntents.create;
  f.stripe.paymentIntents.create = async (...args) => {
    const payment = await create(...args);
    const next = await f.event({eventId: 'rerental-event-002', transactionId: 'transaction-002', paymentIntentId: 'pi_next'});
    await f.service.ingest(f.installation, f.kiosk, next); await f.service.tick(); return payment;
  };
  f.advance(8 * 86400000); await f.service.tick(); await f.service.tick();
  const r = f.db.rows.get('rentals/pi_paid');
  assert.equal(r.localSettlement.targetCents, 200); assert.equal(r.totalCharged, 2);
  assert.equal(r.finalPaymentIntentId, 'pi_final');
  assert.equal(f.calls.filter(c => c[0] === 'overage').length, 1);
  assert.equal(f.calls.filter(c => c[0] === 'refund').length, 1);
});

test('a legacy sweep write cannot leave the recovered local rental waiting until its purchase deadline', async () => {
  const f = fixture(), old = await f.event(); await f.service.ingest(f.installation, f.kiosk, old); f.advance(3600000);
  const r = f.db.rows.get('rentals/pi_paid');
  Object.assign(r, {status: 'returned', returnType: 'sweep-return', returnTime: new Date(f.clock()).toISOString(), returnTimeEstimated: true});
  f.advance(3600000);
  await f.service.ingest(f.installation, f.kiosk, await f.event({eventId: 'rerental-event-002', transactionId: 'transaction-002', paymentIntentId: 'pi_next'}));
  await f.service.tick();
  const recovered = f.db.rows.get('rentals/pi_paid');
  assert.equal(recovered.returnTime, r.returnTime); assert.equal(recovered.localSettlement.targetCents, 200);
  assert.equal(recovered.localSettlement.state, 'completed');
});

test('recovering the physical loan cannot bypass an existing unresolved payment verification gate', async () => {
  const f = fixture(), old = await f.event(); await f.service.ingest(f.installation, f.kiosk, old);
  f.db.rows.get('rentals/pi_paid').localSettlement = {state: 'verification_pending', reason: 'Inspect an ambiguous Stripe operation'};
  f.advance(3600000);
  await f.service.ingest(f.installation, f.kiosk, await f.event({eventId: 'rerental-event-002', transactionId: 'transaction-002', paymentIntentId: 'pi_next'}));
  await f.service.tick();
  const r = f.db.rows.get('rentals/pi_paid');
  assert.equal(r.status, 'returned'); assert.equal(r.returnRecovery.policy, 'original_minimum');
  assert.equal(r.localSettlement.state, 'verification_pending'); assert.deepEqual(f.calls, []);
});

test('reference allocation includes stable signed receipt capabilities before a rental exists', async () => {
  const receipts=createReceiptService({store:{getRental:async()=>null},signingKey:'allocation-receipt-fixture-key-32-bytes-long',publicBaseUrl:'https://chargerentstations.com/media-kiosk'});
  const f=fixture('FULLPRICE',{receiptService:receipts});
  const {tokenHash}=require('./kioskTerminal');
  const token='authenticated-installation-token-with-32-chars';
  const installation={...f.installation,id:tokenHash(token),packageName:'com.chargerent.media.lab',stripeReaderType:'stripe_m2',slotNumbers:[1,2]};
  f.db.rows.set('kioskInstallations/'+installation.id,installation);
  const request={method:'POST',path:'/v1/reference-block',headers:{authorization:'Bearer '+token,'x-chargerent-station':installation.stationId},body:{requestId:'receipt-allocation-request-1'}};
  const block=await f.service.handle(request), retry=await f.service.handle(request);
  assert.deepEqual(retry,block);assert.equal(Object.keys(block.receipts).length,100);
  assert.equal(block.receipts.R0000000,receipts.prepareReference('R0000000').receiptUrl);
  assert.equal([...f.db.rows.keys()].some(key=>key.startsWith('rentals/')),false);
  assert.deepEqual(f.calls,[]);
});

test('reader recovery requires app support, confirmation and scoped reload access without motor targets', async () => {
  const f = fixture(); const kiosk = f.db.rows.get('kiosks/id-test');
  Object.assign(kiosk, {online: true, info: {client: 'VENUE'}, localHeartbeatAt: new Date(f.clock()).toISOString(),
    localController: {pending: false, readerRecovery: true}});
  const input = {requestId: 'reader-recovery-001', stationid: 'US8001', action: 'recover reader', confirmed: true};
  await assert.rejects(f.service.commands.queue({...input, confirmed: false}, {isAdmin: true}), /Confirm/);
  await assert.rejects(f.service.commands.queue(input, {profile: {clientId: 'OTHER', commands: {reload: true}}}), /Not allowed/);
  await assert.rejects(f.service.commands.queue(input, {profile: {clientId: 'VENUE', commands: {eject: true}}}), /Not allowed/);
  kiosk.localController.readerRecovery = false;
  await assert.rejects(f.service.commands.queue(input, {isAdmin: true}), /updated kiosk app/);
  kiosk.localController.readerRecovery = true; kiosk.localController.pending = true;
  await assert.rejects(f.service.commands.queue(input, {isAdmin: true}), /reserved/);
  kiosk.localController.pending = false;
  const auth = {profile: {clientId: 'VENUE', commands: {reload: true}}};
  const queued = await f.service.commands.queue(input, auth);
  assert.deepEqual(queued.targets, []);
  assert.equal((await f.service.commands.queue(input, auth)).id, queued.id);
  assert.equal((await f.service.commands.claim(f.installation)).id, queued.id);
  assert.equal(await f.service.commands.claim(f.installation), null);
  await f.service.commands.complete(f.installation, queued.id, {state: 'completed', message: 'Card reader reconnected.'});
  assert.equal((await f.service.commands.status(queued.id, auth)).state, 'completed');
  assert.deepEqual(f.calls, []);
});

test('reader recovery admits only the advertised unused card handoff while a reservation exists', async () => {
  const f = fixture(), kiosk = f.db.rows.get('kiosks/id-test');
  Object.assign(kiosk, {online: true, localHeartbeatAt: new Date(f.clock()).toISOString(),
    localController: {pending: true, readerRecovery: true, maintenanceHandoff: true, idleCardCollection: true}});
  const input = {requestId: 'reader-recovery-idle-001', stationid: 'US8001', action: 'recover reader', confirmed: true};
  assert.deepEqual((await f.service.commands.queue(input, {isAdmin: true})).targets, []);
  kiosk.localController.idleCardCollection = false;
  await assert.rejects(f.service.commands.queue({...input, requestId: 'reader-recovery-busy-002'}, {isAdmin: true}), /reserved/);
});

test('app exit is confirmed, scoped, capability gated and never has motor targets', async () => {
  const f = fixture(), kiosk = f.db.rows.get('kiosks/id-test');
  Object.assign(kiosk, {online: true, info: {client: 'VENUE'}, localHeartbeatAt: new Date(f.clock()).toISOString(),
    localController: {pending: false, appExit: true}});
  const input = {requestId: 'app-exit-001', stationid: 'US8001', action: 'exit app', confirmed: true};
  await assert.rejects(f.service.commands.queue({...input, confirmed: false}, {isAdmin: true}), /Confirm/);
  await assert.rejects(f.service.commands.queue(input, {profile: {clientId: 'OTHER', commands: {reload: true}}}), /Not allowed/);
  await assert.rejects(f.service.commands.queue(input, {profile: {clientId: 'VENUE', commands: {eject: true}}}), /Not allowed/);
  kiosk.localController.appExit = false;
  await assert.rejects(f.service.commands.queue(input, {isAdmin: true}), /updated kiosk app/);
  kiosk.localController.appExit = true;
  const auth = {profile: {clientId: 'VENUE', commands: {reload: true}}};
  const queued = await f.service.commands.queue(input, auth);
  assert.deepEqual(queued.targets, []);
  assert.equal((await f.service.commands.queue(input, auth)).id, queued.id);
  assert.equal((await f.service.commands.claim(f.installation)).id, queued.id);
  assert.equal(await f.service.commands.claim(f.installation), null);
  await f.service.commands.complete(f.installation, queued.id, {state: 'completed', message: 'Kiosk app exited to Android.'});
  assert.equal((await f.service.commands.status(queued.id, auth)).state, 'completed');
  assert.deepEqual(f.calls, []);
});

test('app exit admits idle card handoff and rejects processing or stale controller state', async () => {
  const f = fixture(), kiosk = f.db.rows.get('kiosks/id-test');
  Object.assign(kiosk, {online: true, localHeartbeatAt: new Date(f.clock()).toISOString(),
    localController: {pending: true, appExit: true, maintenanceHandoff: true, idleCardCollection: true}});
  const input = {requestId: 'app-exit-idle-001', stationid: 'US8001', action: 'exit app', confirmed: true};
  assert.deepEqual((await f.service.commands.queue(input, {isAdmin: true})).targets, []);
  kiosk.localController.idleCardCollection = false;
  await assert.rejects(f.service.commands.queue({...input, requestId: 'app-exit-busy-002'}, {isAdmin: true}), /reserved/);
  kiosk.localHeartbeatAt = new Date(f.clock() - 46000).toISOString();
  await assert.rejects(f.service.commands.queue({...input, requestId: 'app-exit-stale-003'}, {isAdmin: true}), /stale/);
});

test('barcode-only configuration cannot become unrestricted free rental and requires app capability', async () => {
  const f = fixture(); Object.assign(f.kiosk.pricing, {barcodeCheckout: true, cardCheckout: false}); f.kiosk.info = {client: 'SMCL'};
  const c = await f.service.configuration(f.installation, f.kiosk);
  assert.deepEqual(c.checkoutMethods, ['barcode']); assert.equal(c.pricing.barcodeApprovalRequired, true);
  assert.equal(c.pricing.barcodeReady, false); assert.equal(c.pricing.paymentAmountCents, 0);
  const token = 't'.repeat(48), {tokenHash} = require('./kioskTerminal');
  f.db.rows.set(`kioskInstallations/${tokenHash(token)}`, {...f.installation, slotNumbers: [1, 2]});
  const req = {method: 'GET', path: '/v1/config', headers: {authorization: `Bearer ${token}`, 'x-chargerent-station': f.installation.stationId}};
  await assert.rejects(f.service.handle(req), /Update the kiosk app/);
  assert.equal((await f.service.handle({...req, headers: {...req.headers, 'x-chargerent-barcode-checkout': '1'}})).pricing.barcodeApprovalRequired, true);
  await assert.rejects(f.service.handle({method: 'POST', path: '/v1/barcode/authorize', headers: {}, body: {}}), /installation token/);
});
test('card and barcode offers remain distinct immutable snapshots; fabricated scan rentals are rejected', async () => {
  const f = fixture(); Object.assign(f.kiosk.pricing, {barcodeCheckout: true, cardCheckout: true}); f.kiosk.info = {client: 'SMCL'};
  f.db.rows.set('clientBarcodeIntegrations/SMCL', {enabled: true, kind: 'library_sierra', endpoint: 'https://library.example.com/approve'});
  const c = await f.service.configuration(f.installation, f.kiosk);
  assert.deepEqual(c.checkoutMethods, ['card', 'barcode']); assert.equal(c.pricing.paymentAmountCents, 3000);
  assert.equal(c.barcodeOffer.pricing.barcodeApprovalRequired, true); assert.equal(c.barcodeOffer.pricing.barcodeReady, true);
  assert.notEqual(c.barcodeOffer.pricingVersion, c.pricingVersion);
  const event = await f.event({paymentMode: 'offline', paymentIntentId: null, pricingVersion: c.barcodeOffer.pricingVersion});
  await assert.rejects(f.service.ingest(f.installation, f.kiosk, event), /matching server approval/);
});

async function libraryReturnFixture({checkInReady = true} = {}) {
  const connectorCalls = [];
  let checkedOut = false, canCheckIn = checkInReady;
  const f = fixture('FULLPRICE', {barcodeInvoke: async (_, body) => {
    connectorCalls.push(body);
    if (body.operation === 'authorize') {
      if (checkedOut) return {requestId: body.requestId, decision: 'declined'};
      checkedOut = true;
      return {requestId: body.requestId, decision: 'approved', authorizationId: 'sierra-loan-test'};
    }
    if (body.operation === 'return') {
      if (!canCheckIn) return {ack: body.requestId, resolved: false};
      checkedOut = false;
    }
    return {ack: body.requestId, resolved: true};
  }});
  Object.assign(f.kiosk.pricing, {barcodeCheckout: true, cardCheckout: false}); f.kiosk.info = {client: 'SMCL'};
  f.db.rows.set('clientBarcodeIntegrations/SMCL', {enabled: true, kind: 'library_sierra', mode: 'mock', endpoint: 'https://library.example.com/approve'});
  const e = await f.event({paymentMode: 'offline', paymentIntentId: null});
  const {createLibraryItemBarcodes} = require('./libraryItemBarcodes');
  const pool = createLibraryItemBarcodes({db: f.db, now: f.clock});
  await pool.importPool({clientId: 'SMCL', barcodes: ['39041121576994'], actorId: 'operator'});
  await pool.configurePool({clientId: 'SMCL', enabled: true, stationIds: ['US8001'], actorId: 'operator'});
  await f.service.ingest(f.installation, f.kiosk, {eventId: 'pre-loan-inventory', type: 'heartbeat', stationId: e.stationId,
    provisionId: e.provisionId, vendor: 'lita', occurredAt: e.occurredAt, online: true, modules: [{id: '1', position: 1,
      slots: [{position: 1, present: true, chargerId: e.chargerId, batteryLevel: 100}, {position: 2, present: false}]}]});
  const scan = {transactionId: e.transactionId, pricingVersion: e.pricingVersion,
    barcode: '00001234567890', board: e.board, slot: e.slot, chargerId: e.chargerId};
  const approved = await f.service.barcodeCheckout.authorize(f.installation, f.kiosk, scan);
  e.barcodeAuthorizationId = approved.command.authorizationId;
  await f.service.ingest(f.installation, f.kiosk, e);
  await f.service.ingest(f.installation, f.kiosk, e);
  const rentals = [...f.db.rows.entries()].filter(([key]) => key.startsWith('rentals/'));
  assert.equal(rentals.length, 1); const rental = rentals[0][1];
  assert.equal(rental.checkoutMethod, 'barcode'); assert.equal(rental.barcodeClientId, 'SMCL');
  assert.equal(rental.barcodeProvider, 'library_sierra'); assert.equal(rental.libraryItemBarcode, '39041121576994');
  assert.equal(rental.barcodeMode, 'mock');
  assert.equal(rental.paymentRequired, false); assert.equal(rental.totalCharged, 0);
  assert.equal(f.calls.length, 0);
  f.advance(1000);
  const ret = {eventId: 'barcode-return-test', type: 'return', transactionId: 'return-transaction-test', stationId: e.stationId,
    rentalTransactionId: e.transactionId, provisionId: e.provisionId, vendor: 'lita', moduleId: '1', board: 1, slot: 2,
    chargerId: e.chargerId, occurredAt: new Date(f.clock()).toISOString()};
  return {...f, connectorCalls, ret, e, nextScan: {...scan, transactionId: 'next-library-scan', slot: 2},
    enableCheckIn: () => { canCheckIn = true; }};
}

test('approved client scan becomes one barcode rental and a confirmed return is queued for its original client', async () => {
  const f = await libraryReturnFixture();
  const {connectorCalls, ret, e} = f;
  const {chargerKey} = require('./libraryItemBarcodes');
  await f.service.ingest(f.installation, f.kiosk, ret); await f.service.tick();
  const jobs = [...f.db.rows.values()].filter(value => value.clientId === 'SMCL' && value.event?.operation === 'return');
  assert.equal(jobs.length, 1); assert.equal(jobs[0].authorizationId, e.barcodeAuthorizationId);
  assert.equal(jobs[0].state, 'completed');
  assert.deepEqual(connectorCalls.map(call => call.operation), ['authorize', 'outcome', 'return']);
  assert.equal(connectorCalls.every(call => call.itemBarcode === '39041121576994'), true);
  assert.equal(f.db.rows.get(`barcodeCheckoutStationLocks/${f.installation.id}`), undefined);
  assert.equal(f.db.rows.get(`libraryChargerItems/${chargerKey(e.chargerId)}`).itemBarcode, '39041121576994');
  assert.deepEqual(f.db.rows.get('libraryBarcodePools/SMCL').availableBarcodes, []);
  assert.equal([...f.db.rows.values()].some(value => JSON.stringify(value).includes('00001234567890')), false);
});

test('an authenticated library return launches check-in before a receipt poll, scheduled run or new scan', async () => {
  const f = await libraryReturnFixture();
  const {ret, e, connectorCalls} = f;
  assert.deepEqual(connectorCalls.map(call => call.operation), ['authorize']);
  await f.service.ingest(f.installation, f.kiosk, ret);
  await f.service.ingest(f.installation, f.kiosk, ret);
  const checkIns = [...f.db.rows.entries()].filter(([key, job]) =>
    key.startsWith('barcodeCheckoutOutbox/') && job.event?.operation === 'return');
  assert.equal(checkIns.length, 1);
  const [path, job] = checkIns[0];
  assert.equal(job.authorizationId, e.barcodeAuthorizationId);
  assert.equal(job.state, 'pending');
  const jobId = path.split('/')[1];
  assert.equal(await f.service.barcodeCheckout.deliverLibraryCheckIn(jobId), true);
  assert.deepEqual(connectorCalls.map(call => call.operation), ['authorize', 'outcome', 'return']);
  assert.equal(connectorCalls[2].requestId, jobId);
  assert.equal(f.db.rows.get(path).state, 'completed');
  await f.service.barcodeCheckout.deliverLibraryCheckIn(jobId);
  assert.equal(connectorCalls.length, 3);
  assert.equal((await f.service.barcodeCheckout.authorize(f.installation, f.kiosk, f.nextScan)).decision, 'approved');
  assert.deepEqual(connectorCalls.map(call => call.operation), ['authorize', 'outcome', 'return', 'authorize']);
});

test('the next library scan completes the reported return before asking for a new loan, without waiting for the worker', async () => {
  const f = await libraryReturnFixture();
  const approve = () => f.service.barcodeCheckout.authorize(f.installation, f.kiosk, f.nextScan);
  await assert.rejects(approve(), {code: 'library-return-pending'});
  assert.deepEqual(f.connectorCalls.map(call => call.operation), ['authorize']);
  await f.service.ingest(f.installation, f.kiosk, f.ret);
  const approved = await approve();
  assert.equal(approved.decision, 'approved');
  assert.equal(approved.command.slot, 2);
  assert.deepEqual(f.connectorCalls.map(call => call.operation), ['authorize', 'outcome', 'return', 'authorize']);
  assert.equal(f.connectorCalls[2].transactionId, f.e.transactionId);
  await f.service.tick();
  assert.equal(f.connectorCalls.length, 4, 'the worker must not deliver a completed check-in again');
});

test('an unresolved check-in leaves no new approval or hold and retries the identical return after backoff', async () => {
  const f = await libraryReturnFixture({checkInReady: false});
  const approve = () => f.service.barcodeCheckout.authorize(f.installation, f.kiosk, f.nextScan);
  await f.service.ingest(f.installation, f.kiosk, f.ret);
  await assert.rejects(approve(), {code: 'library-return-pending'});
  assert.equal(f.db.rows.get(`barcodeCheckoutStationLocks/${f.installation.id}`), undefined);
  assert.equal([...f.db.rows.keys()].filter(key => key.startsWith('barcodeCheckoutRequests/')).length, 1);
  await assert.rejects(approve(), {code: 'library-return-pending'});
  assert.deepEqual(f.connectorCalls.map(call => call.operation), ['authorize', 'outcome', 'return']);
  f.enableCheckIn(); f.advance(60001);
  assert.equal((await approve()).decision, 'approved');
  assert.equal(f.connectorCalls[2].requestId, f.connectorCalls[3].requestId);
  assert.deepEqual(f.connectorCalls.map(call => call.operation), ['authorize', 'outcome', 'return', 'return', 'authorize']);
});

test('unmatched return reports no matching rental while retaining the physical event without fabricating a rental', async () => {
  const f = fixture();
  const event = {eventId: 'return-unmatched-test', type: 'return', stationId: 'US8001', provisionId: 'id-test', vendor: 'lita',
    occurredAt: new Date(f.clock()).toISOString(), chargerId: 'UNKNOWN-CHARGER', board: 1, slot: 2};
  await f.service.ingest(f.installation, f.kiosk, event);
  const result = await f.service.returnReceipt(f.installation, event.eventId);
  assert.equal(result.noMatchingRental, true); assert.equal(result.receipt, null); assert.equal(result.state, 'pending');
  await f.service.tick();
  const saved = [...f.db.rows.values()].find(value => value.event?.eventId === event.eventId);
  assert.equal(saved.state, 'pending'); assert.equal(saved.event.chargerId, event.chargerId);
  assert.equal([...f.db.rows.keys()].some(key => key.startsWith('rentals/')), false);
  assert.deepEqual(f.calls, []);
});

test('fresh library inventory assigns an item barcode once and publishes pool exhaustion without changing physical availability', async () => {
  const f = fixture(), {createLibraryItemBarcodes, chargerKey} = require('./libraryItemBarcodes');
  f.kiosk.info = {client: 'SMCL'}; f.kiosk.pricing.barcodeCheckout = true;
  f.db.rows.set('clientBarcodeIntegrations/SMCL', {kind: 'library_sierra', enabled: false});
  const pool = createLibraryItemBarcodes({db: f.db, now: f.clock});
  await pool.importPool({clientId: 'SMCL', barcodes: ['39041121576994'], actorId: 'operator'});
  await pool.configurePool({clientId: 'SMCL', enabled: true, stationIds: ['US8001'], actorId: 'operator'});
  const event = {eventId: 'library-inventory-001', type: 'heartbeat', stationId: 'US8001', provisionId: 'id-test', vendor: 'lita',
    occurredAt: new Date(f.clock()).toISOString(), online: true, modules: [{id: '1', position: 1,
      slots: [{position: 1, present: true, chargerId: 'LC001AB', batteryLevel: 100}, {position: 2, present: false}]}]};
  await f.service.ingest(f.installation, f.kiosk, event);
  await f.service.ingest(f.installation, f.kiosk, event);
  let stored = f.db.rows.get('kiosks/id-test');
  assert.equal(stored.modules[0].slots[0].libraryItemBarcode, '39041121576994');
  assert.equal(stored.libraryBarcodeInventory.availableCount, 0); assert.equal(stored.libraryBarcodeInventory.assignedCount, 1);
  assert.equal(f.db.rows.get(`libraryChargerItems/${chargerKey('LC001AB')}`).itemBarcode, '39041121576994');
  f.advance(1000);
  await f.service.ingest(f.installation, f.kiosk, {...event, eventId: 'library-inventory-002', occurredAt: new Date(f.clock()).toISOString(),
    modules: [{id: '1', position: 1, slots: [{position: 1, present: true, chargerId: 'NEW-CHARGER', batteryLevel: 100},
      {position: 2, present: true, chargerId: 'LC001AB', batteryLevel: 100}]}]});
  stored = f.db.rows.get('kiosks/id-test');
  assert.equal(stored.modules[0].slots[0].libraryItemBarcodeState, 'awaiting_barcode');
  assert.equal(stored.modules[0].slots[1].libraryItemBarcode, '39041121576994');
  assert.equal(stored.libraryBarcodeInventory.awaitingBarcode, 1); assert.equal(stored.count, 2);
  assert.equal(f.db.rows.get(`libraryChargerItems/${chargerKey('NEW-CHARGER')}`), undefined);
});

test('support close settles the immutable local rental without claiming a physical return',async()=>{
 const f=fixture(),e=await f.event();await f.service.ingest(f.installation,f.kiosk,e);f.advance(30*60000);
 const rentalId='pi_paid';f.db.rows.set('supportTickets/CASE-CLOSE',{linkedRental:{documentId:rentalId}});
 const closes=require('./supportRentalClose').createSupportRentalClose({db:f.db,admin:{firestore:{FieldValue:{serverTimestamp:()=>new Date(f.clock())}}},now:f.clock});
 const data={ticketId:'CASE-CLOSE',rentalId,requestId:'close-local-original-001'},auth={uid:'admin',isAdmin:true};
 const quote=await closes.preview(data,auth);assert.equal(quote.amountCents,200);
 await closes.start({...data,quoteVersion:quote.quoteVersion},auth);await f.service.settle(rentalId);
 assert.equal((await closes.status(data,auth)).state,'completed');
 let rental=f.db.rows.get('rentals/'+rentalId);assert.equal(rental.totalCharged,2);assert.equal(rental.physicalReturnStatus,'outstanding');
 const closed=structuredClone(rental);
 f.advance(60000);await f.service.ingest(f.installation,f.kiosk,returnEvent(f,e));await f.service.tick();
 rental=f.db.rows.get('rentals/'+rentalId);assert.deepEqual(rental,closed);
 assert.equal(rental.totalCharged,2);assert.equal(f.calls.filter(c=>c[0]==='capture').length,1);
 f.advance(60000);const delayed=returnEvent(f,e);delayed.eventId='return-uncorrelated-after-close';delete delayed.rentalTransactionId;
 await f.service.ingest(f.installation,f.kiosk,delayed);await f.service.tick();
 const pending=[...f.db.rows.entries()].find(([key,row])=>key.startsWith('localStationEvents/')&&row.event?.eventId===delayed.eventId)?.[1];
 assert.equal(pending?.state,'ignored_closed_rental');
 assert.equal(f.db.rows.get('rentals/'+rentalId).totalCharged,2);
});

test('dashboard-closed local rentals ignore delayed returns and a newer open rental still returns normally',async()=>{
 const f=fixture(),old=await f.event();await f.service.ingest(f.installation,f.kiosk,old);f.advance(30*60000);
 const closed={...f.db.rows.get('rentals/pi_paid'),status:'returned',forceClosed:true,
  returnTime:new Date(f.clock()).toISOString(),totalCharged:2,paymentSettlement:{status:'completed',finalChargeCents:200}};
 f.db.rows.set('rentals/pi_paid',closed);f.db.rows.delete('localStationBillingJobs/pi_paid');
 const original=structuredClone(closed);f.advance(60000);
 await f.service.ingest(f.installation,f.kiosk,returnEvent(f,old));await f.service.tick();assert.deepEqual(f.db.rows.get('rentals/pi_paid'),original);
 f.advance(60000);const next=await f.event({eventId:'rental-after-close',transactionId:'transaction-after-close',paymentIntentId:'pi_newloan'});
 await f.service.ingest(f.installation,f.kiosk,next);f.advance(60000);
 const returned={...returnEvent(f,next),eventId:'return-new-open-rental'};delete returned.rentalTransactionId;
 await f.service.ingest(f.installation,f.kiosk,returned);await f.service.tick();
 assert.equal(f.db.rows.get('rentals/pi_newloan').returnTime,returned.occurredAt);assert.equal(f.db.rows.get('rentals/pi_newloan').status,'returned');
 assert.deepEqual(f.db.rows.get('rentals/pi_paid'),original);
 assert.deepEqual(f.calls.filter(c=>['capture','refund','overage'].includes(c[0])).map(c=>[c[0],c[1]]),[['capture','pi_newloan']]);
});
