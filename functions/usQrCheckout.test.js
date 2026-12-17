'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {FakeDb}=require('./testsupport/ctf7FakeDb');
const {createUsQrCheckout,OWNER}=require('./usQrCheckout');
let defaultProfile;
test.before(async()=>{defaultProfile=(await import('./qrCheckoutProfile.mjs')).defaultQrProfile();});
function fixture(option = 'FULLPRICE', options = {}) {
  const db = new FakeDb(), calls = [], intents = new Map(), checkoutSessions = new Map(), refunds = new Map(), extraOperations = new Map();
  let clock = Date.parse('2026-11-22T10:00:00Z'), vendState = 'dispensed', inventoryState = 'available', failCreate = false;
  const removed = new Set();
  const kiosk = {stationid: 'US8015', active: true, enabled: true, info: {country: 'US', client: 'CHARGEDROPS', location: 'Phoenix', place: 'Test venue'},
    hardware: {type: 'CK12', gateway: 'STRIPE', gatewayoptions: option, power: 80},
    pricing: {profile: 'TEST', webapp: true, text: 'PURCHASE - SIMPLE DAILY', currency: 'USD', authamount: 2, buyprice: 35,
      dailyprice: 5, initialperiod: 24, overdue: 1, rate: [{time: 60, price: 2}, {time: 1440, price: 5}], taxrate: 0},
    modules: [{id: '123456789012345', slots: [1, 2, 3, 4].map(position => ({position}))}],
    mobileCheckout: {enabled: true, protocolVerified: true, returnPathVerified: true, exclusiveControlVerified: true,
      mqttModules: [{productKey: 'US8015', clientId: '123456789012345', moduleId: '123456789012345', topicVersion: 'user', slotCount: 4}]}};
  db.rows.set('kiosks/id-US8015', kiosk);
  const policy=structuredClone(defaultProfile);
  const config = {enabled: true, stationIds:['US8015'], browserKeys:{acct_test:{test:'pk_test_fixture'}}, profiles: {TEST: {mode: 'test', country: 'US', accountId: 'acct_test', secretName: 'STRIPE_TEST_SECRET_KEY'}}};
  const gateway = {availability: async () => ({state: inventoryState, candidates: inventoryState === 'available' ?
    [1, 2].map(slot => ({moduleId: kiosk.modules[0].id, board: 1, slot, chargerId: String(10000 + slot), batteryLevel: 95})).filter(c => !removed.has(c.chargerId)) : []}),
  async vend(k, candidate, mark) {calls.push(['vend', candidate.chargerId]); if (vendState === 'failed') return {state: 'failed'};
    await mark(); calls.push(['motor']); if (vendState === 'throw') throw new Error('connection-lost-after-dispatch');
    if (vendState === 'dispensed') removed.add(candidate.chargerId);
    return {state: vendState, confirmedAt: new Date(clock).toISOString(), confirmationSource: 'mobile_popup_ack_and_absence'};},
  verifyReturn: async () => true,
  stock: async () => [{slots: [1, 2].map(slot => ({chargerId: String(10000 + slot), present: !removed.has(String(10000 + slot))}))}]};
  const stripe = {customers:{update:async()=>({id:'cus_test'})}, accounts: {retrieve: async () => ({id: 'acct_test', country: 'US'})},
    checkout: {sessions: {
      async create(params, opts) {calls.push(['create-session', params, opts]); const id = `cs_${params.client_reference_id}`;
        if (!checkoutSessions.has(id)) checkoutSessions.set(id, {id, url: `https://checkout.stripe.com/c/pay/${id}`, status: 'open', livemode: false,
          client_reference_id: params.client_reference_id, metadata: params.metadata, ui_mode:params.ui_mode, client_secret:['embedded_page','elements'].includes(params.ui_mode)?`${id}_secret_private`:null, params});
        if (failCreate) {failCreate = false; throw new Error('response-lost');} return checkoutSessions.get(id);},
      async retrieve(id) {const s = checkoutSessions.get(id); return {...s, payment_intent: s.paymentIntentId ? structuredClone(intents.get(s.paymentIntentId)) : null};},
      async expire(id) {calls.push(['expire', id]); checkoutSessions.get(id).status = 'expired';},
    }}, paymentIntents: {
      async update(id,params){Object.assign(intents.get(id)||{},params);return intents.get(id);},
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
  const service = createUsQrCheckout({db, gateway, getStripeClient: async () => stripe, getConfig: async () => config,
    getQrProfile:async()=>policy, now: () => clock, sendSms: async message => {calls.push(['sms', message]); return {sid: 'SM_test'};},...options});
  return {db, service, calls, kiosk, policy, config, intents, gateway, stripe, refunds, extraOperations,
    setVend(state) {vendState = state;}, setInventory(state) {inventoryState = state;}, advance(ms) {clock += ms;},
    loseCreate() {failCreate = true;},
    async start(extra = {}) {const offer = await service.station('US8015');
      const input = {stationId: 'US8015', offerVersion: offer.offerVersion,termsVersion:offer.termsVersion, accepted: true, presentation:'elements', customerDetails:{firstName:'Sample',lastName:'Guest',email:'sample@example.com',phone:'+1 555 123 4567'},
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
    async returnCharger(id, receivedAt = new Date(clock).toISOString()) {const flow = db.rows.get(`usQrCheckouts/${id}`);
      await service.returned({stationId: 'US8015', provisionId: 'id-US8015', moduleId: flow.candidate.moduleId,
        chargerId: flow.candidate.chargerId, slot: flow.candidate.slot, receivedAt});},
  };
}

test('US checkout stays within its commissioned US station and US Stripe account',async()=>{
 const f=fixture();await assert.rejects(f.service.station('CD0001'),/station link/);
 await assert.rejects(f.service.station('CA8019'),/station link/);
 f.config.stationIds=[];await assert.rejects(f.start(),/not enabled/);
 f.config.stationIds=['US8015'];f.config.profiles.TEST.country='CA';await assert.rejects(f.start(),/being prepared/);
 assert.equal(f.calls.length,0);
});
test('enabled customer form is required by the server before payment reservation',async()=>{
 const f=fixture();await assert.rejects(f.start({customerDetails:{firstName:'Guest'}}),/lastName/);assert.equal(f.calls.length,0);
 const {result}=await f.start();assert.equal(f.db.rows.get(`usQrCheckoutContacts/${result.checkoutId}`).email,'sample@example.com');
 assert.equal(f.db.rows.has(`mobileCheckouts/${result.checkoutId}`),false);
});
test('disabled customer form ignores supplied data and creates no contact record',async()=>{
 const f=fixture();f.policy.customerForm.enabled=false;const {result}=await f.start({customerDetails:{email:'ignored@example.com',unexpected:'not retained'}});
 assert.equal(f.db.rows.has(`usQrCheckoutContacts/${result.checkoutId}`),false);
 assert.equal(f.db.rows.get(`usQrCheckouts/${result.checkoutId}`).emailEnabled,false);
 assert.equal(JSON.stringify(f.db.rows.get(`usQrCheckouts/${result.checkoutId}`)).includes('ignored@example.com'),false);
});
test('station preparation exposes only a publishable key and creates no payment or reservation',async()=>{
 const f=fixture();const value=await f.service.station('US8015');
 assert.deepEqual(value.paymentSetup,{publishableKey:'pk_test_fixture'});
 assert.equal(f.calls.length,0);
 assert.equal([...f.db.rows.keys()].some(key=>/^(usQrCheckouts|usQrCheckoutContacts|kioskTerminalReservations|rentals)\//.test(key)),false);
 assert.equal(JSON.stringify(value).includes('STRIPE_TEST_SECRET_KEY'),false);
 delete f.config.browserKeys.acct_test;await assert.rejects(f.service.station('US8015'),/Secure payment is being prepared/);
 assert.equal(f.calls.length,0);
});
test('prepared payment cannot dispense until the form and current terms are accepted',async()=>{
 const f=fixture();const {result}=await f.start({accepted:false,prepareOnly:true,customerDetails:undefined});
 f.paid(result.checkoutId);await f.service.reconcile(result.checkoutId);
 assert.equal(f.calls.some(c=>c[0]==='motor'),false);assert.equal((await f.service.status(result.checkoutId,result.token)).state,'canceled');
});
test('form-off deferred consent reserves without requiring an email',async()=>{
 const f=fixture();f.policy.customerForm.enabled=false;const {result}=await f.start({accepted:false,prepareOnly:true,customerDetails:undefined});
 const reserved=await f.service.reserve(result.checkoutId,result.token,{accepted:true,termsVersion:'chargerent-us-qr-2026-12-08-v1'});
 assert.equal(reserved.pendingConsent,false);assert.equal(reserved.emailEnabled,false);assert.equal(f.db.rows.has(`usQrCheckoutContacts/${result.checkoutId}`),false);
});
test('every payment switch combination is enforced at the motor boundary',async()=>{
 for(let bits=0;bits<8;bits++)for(const method of ['card','apple_pay','google_pay']){
  const f=fixture();f.policy.paymentMethods={applePay:Boolean(bits&1),googlePay:Boolean(bits&2),card:Boolean(bits&4)};
  if(!bits){await assert.rejects(f.start(),/switched off/);continue;}
  const {result}=await f.start();const intent=f.paid(result.checkoutId);
  if(method!=='card')intent.latest_charge.payment_method_details.card.wallet={type:method};
  await f.service.reconcile(result.checkoutId);
  const enabled=method==='card'?Boolean(bits&4):method==='apple_pay'?Boolean(bits&1):Boolean(bits&2);
  assert.equal(f.calls.some(c=>c[0]==='motor'),enabled,`${bits}:${method}`);
  if(!enabled)assert.equal(intent.status,'canceled');
 }
});
test('a policy change after authorization cancels without dispensing',async()=>{
 const f=fixture();const {result}=await f.start();f.paid(result.checkoutId);f.policy.customerForm.enabled=false;
 await f.service.reconcile(result.checkoutId);assert.equal(f.calls.some(c=>c[0]==='motor'),false);
 assert.equal((await f.service.status(result.checkoutId,result.token)).state,'canceled');
});
test('Firestore map ordering cannot change the accepted offer at the motor boundary',async()=>{
 let f;f=fixture('FULLPRICE',{getConfig:async tx=>tx?{...f.config,profiles:{TEST:{accountId:'acct_test',country:'US',secretName:'STRIPE_TEST_SECRET_KEY',mode:'test'}}}:f.config});
 const {result}=await f.start();f.paid(result.checkoutId);
 await f.service.reconcile(result.checkoutId);
 assert.equal(f.calls.filter(c=>c[0]==='motor').length,1);
 assert.equal(f.calls.some(c=>c[0]==='cancel'),false);
 assert.equal((await f.service.status(result.checkoutId,result.token)).state,'rented');
});
test('offer comparison ignores nested map order and detects changed rental rates',async()=>{
 const f=fixture();const before=await f.service.station('US8015');
 const reverse=value=>Array.isArray(value)?value.map(reverse):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).reverse().map(([key,item])=>[key,reverse(item)])):value;
 Object.assign(f.kiosk,reverse(f.kiosk));Object.assign(f.config,reverse(f.config));
 assert.equal((await f.service.station('US8015')).offerVersion,before.offerVersion);
 f.kiosk.pricing.rate[0].price=3;
 assert.notEqual((await f.service.station('US8015')).offerVersion,before.offerVersion);
});
test('a real policy change visible only in the motor transaction cancels before dispatch',async()=>{
 let f;f=fixture('FULLPRICE',{getQrProfile:async(id,tx)=>tx?{...f.policy,paymentMethods:{...f.policy.paymentMethods,card:false}}:f.policy});
 const {result}=await f.start();const intent=f.paid(result.checkoutId);
 await f.service.reconcile(result.checkoutId);
 assert.equal(f.calls.some(c=>c[0]==='motor'),false);
 assert.equal(intent.status,'canceled');
 assert.equal((await f.service.status(result.checkoutId,result.token)).state,'canceled');
 assert.equal(f.db.rows.get(`usQrCheckouts/${result.checkoutId}`).dispatchedAt,undefined);
});
test('confirmed dispensing, return and settlement retain one billing owner and the US namespace',async()=>{
 const f=fixture();const {result}=await f.start();const intent=f.paid(result.checkoutId);
 await f.service.reconcile(result.checkoutId);await f.service.reconcile(result.checkoutId);
 assert.equal(f.calls.filter(c=>c[0]==='motor').length,1);
 const rental=f.db.rows.get(`rentals/${intent.id}`);assert.equal(rental.billingOwner,OWNER);assert.equal(rental.mobileCheckoutCollection,'usQrCheckouts');assert.equal(rental.checkoutBrand,'chargerent');
 f.advance(60000);await f.returnCharger(result.checkoutId);await f.service.settle(result.checkoutId);
 assert.equal(f.db.rows.get(`usQrCheckouts/${result.checkoutId}`).state,'returned');
 assert.equal(f.calls.filter(c=>c[0]==='capture').length,1);
});
test('an ambiguous motor result is never automatically dispatched again',async()=>{
 const f=fixture();const {result}=await f.start();f.paid(result.checkoutId);f.setVend('throw');
 await assert.rejects(f.service.reconcile(result.checkoutId),/connection-lost/);f.advance(130000);
 await f.service.reconcile(result.checkoutId);assert.equal(f.calls.filter(c=>c[0]==='motor').length,1);
 assert.equal((await f.service.status(result.checkoutId,result.token)).state,'verification_pending');
});
test('guard-error cleanup cannot cancel a hold after the durable motor marker',async()=>{
 const f=fixture();f.gateway.vend=async(k,c,mark)=>{await mark();f.calls.push(['motor']);throw new Error('dispatch-pricing-changed');};
 const {result}=await f.start();const intent=f.paid(result.checkoutId);
 await f.service.reconcile(result.checkoutId);await f.service.reconcile(result.checkoutId);
 assert.equal(f.calls.filter(c=>c[0]==='motor').length,1);assert.equal(intent.status,'requires_capture');
 assert.equal((await f.service.status(result.checkoutId,result.token)).state,'verification_pending');
});
test('New York $45 authorization settles $6 within 24 hours and $45 after 24 hours',async()=>{
 for(const [minutes,expected] of [[1439,600],[1441,4500]]){
  const f=fixture();Object.assign(f.kiosk.pricing,{authamount:45,buyprice:45,dailyprice:6,initialperiod:24,overdue:1,rate:[{time:1440,price:6}]});
  const {result}=await f.start();const intent=f.paid(result.checkoutId);assert.equal(intent.amount,4500);
  await f.service.reconcile(result.checkoutId);f.advance(minutes*60000);await f.returnCharger(result.checkoutId);await f.service.settle(result.checkoutId);
  assert.equal(intent.amount_received,expected);assert.equal(f.calls.filter(c=>c[0]==='capture').length,1);
 }
});

test('French checkout freezes the selected language without changing pricing or payment admission',async()=>{
 const h=fixture();const before=structuredClone(h.kiosk.pricing);const {result}=await h.start({language:'fr'});
 assert.equal(h.db.rows.get(`usQrCheckouts/${result.checkoutId}`).language,'fr');assert.deepEqual(h.kiosk.pricing,before);assert.equal(h.calls.filter(c=>c[0]==='vend').length,0);
});


test('support payment confirmation is absent before authorization and survives a failed paid dispense', async () => {
  const f=fixture();const {result}=await f.start();
  assert.equal((await f.service.status(result.checkoutId,result.token)).paymentConfirmed,false);
  f.paid(result.checkoutId);f.setVend('failed');await f.service.reconcile(result.checkoutId);
  const status=await f.service.status(result.checkoutId,result.token);
  assert.equal(status.paymentConfirmed,true);assert.match(status.customerReference,/^R\d{7}$/);
  assert.equal(f.calls.some(call=>call[0]==='motor'),false);
});
