'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const {FakeDb} = require('./testsupport/ctf7FakeDb');
const {createQrCheckoutProfiles, createPublicQrPageHandler, COLLECTION} = require('./qrCheckoutProfiles');
class HttpsError extends Error {constructor(code, message) {super(message); this.code = code;}}
const chargerent = {uid: 'fixture-chargerent', isAdmin: true, profile: {username: 'chargerent', role: 'admin'}};
function harness() {
  const db = new FakeDb();
  const kiosk = {stationid: 'US0000', provisionid: 'fixture-us', active: true, info: {client: 'DEMO', country: 'US', place: 'Sample venue', address: '1 Example Street', wifiPassword: 'fixture-private'},
    hardware: {type: 'CK12', gateway: 'STRIPE', gatewayoptions: 'FULLPRICE'},
    pricing: {text: 'PURCHASE - HOURLY', currency: 'US', hourlyprice: 3, dailyprice: 3, authamount: 35, buyprice: 35, initialperiod: 1, overdue: 30, taxrate: 0,
      rate: Array.from({length: 12}, (_, i) => ({time: (i + 1) * 60, price: Math.min((i + 1) * 3, 35)}))},
    mobileCheckout: {cables: ['usb_c', 'lightning'], enabled: true, mqttModules: [{clientId: 'private-controller'}]}, admin: {private: 'fixture-admin-secret'}};
  db.rows.set('kiosks/fixture-us', kiosk);
  const service = createQrCheckoutProfiles({db, HttpsError, now: () => '2026-12-09T03:00:00.000Z'});
  const read = (scope = 'station', targetId = 'US0000') => service.read({scope, targetId}, chargerent);
  const save = async (snapshot, profile, auth = chargerent, useDefaults = false) => service.save({scope: snapshot.scope, targetId: snapshot.targetId, expectedVersion: snapshot.version,
    expectedBindingHash: snapshot.bindingHash, expectedDefaultsHash: snapshot.defaultsHash, useDefaults, profile}, auth);
  return {db, kiosk, service, read, save};
}
test('only the verified Chargerent account may read or edit, including against direct API calls', async () => {
  const h = harness(), snapshot = await h.read();
  for (const auth of [null, {uid: 'client', isAdmin: false, profile: {username: 'client', commands: {edit: true}}},
    {uid: 'partner', isAdmin: false, profile: {username: 'partner', role: 'partner'}},
    {uid: 'other-admin', isAdmin: true, profile: {username: 'other-admin', role: 'admin'}},
    {uid: 'spoof', isAdmin: false, profile: {username: 'chargerent'}}, {...chargerent, profile: {...chargerent.profile, active: false}}]) {
    await assert.rejects(h.service.read({scope: 'station', targetId: 'US0000', isAdmin: true, username: 'chargerent'}, auth), {code: auth ? 'permission-denied' : 'unauthenticated'});
    await assert.rejects(h.save(snapshot, snapshot.profile, auth), {code: auth ? 'permission-denied' : 'unauthenticated'});
  }
  assert.equal([...h.db.rows.keys()].filter(key => key.startsWith(COLLECTION)).length, 0);
});
test('client defaults reach public pages and a station override wins without changing pricing or hardware', async () => {
  const h = harness(), before = structuredClone(h.kiosk), root = await h.read('client', 'DEMO');
  const profile = structuredClone(root.profile); profile.text.en.headline = 'Welcome to the venue'; profile.buttonColor = '#006b55';
  await h.save(root, profile);
  assert.equal((await h.service.publicPage('US0000')).profile.text.en.headline, 'Welcome to the venue');
  const station = await h.read(), custom = structuredClone(station.profile); custom.text.en.headline = 'North lobby';
  const saved = await h.save(station, custom); assert.equal(saved.inherited, false);
  assert.equal((await h.service.publicPage('US0000')).profile.text.en.headline, 'North lobby');
  assert.deepEqual(h.db.rows.get('kiosks/fixture-us'), before);
  await h.save(saved, undefined, chargerent, true);
  assert.equal((await h.service.publicPage('US0000')).profile.text.en.headline, 'Welcome to the venue');
});
test('resetting client defaults restores Chargerent defaults and version numbers remain monotonic', async () => {
  const h = harness(), original = await h.read('client', 'DEMO'), profile = structuredClone(original.profile);
  profile.text.en.headline = 'Custom'; const saved = await h.save(original, profile);
  const reset = await h.save(saved, undefined, chargerent, true);
  assert.equal(reset.version, 2); assert.equal(reset.inherited, true); assert.equal(reset.profile.text.en.headline, original.profile.text.en.headline);
});
test('concurrent edits, parent changes, and client membership changes preserve the rejected draft', async () => {
  const h = harness(), original = await h.read(), profile = structuredClone(original.profile);
  profile.text.en.headline = 'First writer'; await h.save(original, profile);
  await assert.rejects(h.save(original, original.profile), {code: 'aborted'});
  const station = await h.read(), root = await h.read('client', 'DEMO'), newDefault = structuredClone(root.profile);
  newDefault.text.en.headline = 'New default'; await h.save(root, newDefault);
  await assert.rejects(h.save(station, station.profile), {code: 'aborted'});
  const client = await h.read('client', 'DEMO'); h.db.rows.get('kiosks/fixture-us').clientAssignment = {version: 1};
  await assert.rejects(h.save(client, client.profile), {code: 'aborted'});
});
test('transfer discards the former client’s station override and invalidates an old editor', async () => {
  const h = harness(), original = await h.read(), profile = structuredClone(original.profile);
  profile.text.en.headline = 'Former owner'; const saved = await h.save(original, profile);
  const kiosk = h.db.rows.get('kiosks/fixture-us'); kiosk.info.client = 'SECOND'; kiosk.clientAssignment = {version: 1};
  assert.notEqual((await h.service.publicPage('US0000')).profile.text.en.headline, 'Former owner');
  await assert.rejects(h.save(saved, profile), {code: 'aborted'});
  const root = await h.read('client', 'SECOND'), next = structuredClone(root.profile); next.text.en.headline = 'New owner'; await h.save(root, next);
  assert.equal((await h.service.publicPage('US0000')).profile.text.en.headline, 'New owner');
});
test('presentation cannot inject prices, permissions, unsafe URLs, invalid language choices or unsupported fields', async () => {
  const h = harness(), original = await h.read();
  const mutations = [p => {p.amountCents = 1;}, p => {p.checkoutEnabled = true;}, p => {p.text.en.price = 'Free';},
    p => {p.logoUrl = 'javascript:alert(1)';}, p => {p.logoUrl = 'http://example.com/logo.png';}, p => {p.logoUrl = 'https://127.0.0.1/logo.png';}, p => {p.logoUrl = 'https://user:pass@example.com/a.png';},
    p => {p.defaultLanguage = 'fr';}, p => {p.languages = [];}, p => {p.backgroundColor = 'url(https://example.com/x)';}, p => {p.text.en.headline = 'x'.repeat(101);}];
  for (const mutate of mutations) {const profile = structuredClone(original.profile); mutate(profile); await assert.rejects(h.save(original, profile), {code: 'invalid-argument'});}
  assert.equal((await h.read()).version, 0);
});
test('the public projection exposes current USD pricing and content, never control, credentials, ownership or audit fields', async () => {
  const h = harness(), output = await h.service.publicPage('US0000'), serialized = JSON.stringify(output);
  assert.equal(output.station.pricing.hourlyCents, 300); assert.equal(output.station.pricing.capCents, 3500); assert.equal(output.station.pricing.authorizationCents, 3500);
  assert.equal(output.checkoutEnabled, false); assert.equal(output.availability, 'unavailable');
  for (const forbidden of ['fixture-private', 'private-controller', 'fixture-admin-secret', 'provisionid', 'updatedBy', 'wifiPassword', 'mqttModules']) assert.equal(serialized.includes(forbidden), false, forbidden);
  const support = new URL(output.supportUrl), terms = new URL(output.termsUrl);
  assert.equal(support.searchParams.get('source'), 'qr_landing_page');
  assert.equal(support.searchParams.get('client'), 'DEMO'); assert.equal(terms.searchParams.get('client'), 'DEMO');
  assert.equal(terms.pathname, '/help/terms'); assert.equal(support.searchParams.get('phone'), 'US');
  h.db.rows.get('kiosks/fixture-us').pricing.taxrate = 10;
  assert.equal((await h.service.publicPage('US0000')).station.pricing.capCents, 3850);
  h.db.rows.get('kiosks/fixture-us').pricing.currency = 'CAN';
  assert.equal((await h.service.publicPage('US0000')).station.pricing, null);
});
test('Canada/CD IDs, mismatched country, duplicate identities and unsupported pricing cannot become US offers', async () => {
  const h = harness();
  for (const id of ['CD0001', '../US0000']) await assert.rejects(h.service.publicPage(id), {code: 'invalid-argument'});
  await assert.rejects(h.service.publicPage('CA8007'), {code:'not-found'});
  const kiosk = h.db.rows.get('kiosks/fixture-us'); kiosk.info.country = 'CA';
  await assert.rejects(h.service.publicPage('US0000'), {code: 'failed-precondition'}); kiosk.info.country = 'US';
  h.db.rows.set('kiosks/duplicate', structuredClone(kiosk)); await assert.rejects(h.service.publicPage('US0000'), {code: 'not-found'}); h.db.rows.delete('kiosks/duplicate');
  kiosk.pricing.hourlyprice = 1; assert.equal((await h.service.publicPage('US0000')).station.pricing, null);
});
test('public HTTP reads are no-store and all write methods are rejected', async () => {
  const h = harness(), handler = createPublicQrPageHandler(h.service);
  const response = () => ({headers: {}, set(key, value) {this.headers[key] = value; return this;}, status(value) {this.code = value; return this;}, json(value) {this.body = value; return this;}});
  const get = response(); await handler({method: 'GET', query: {stationId: 'US0000'}}, get); assert.equal(get.code, 200); assert.equal(get.headers['Cache-Control'], 'no-store');
  const post = response(); await handler({method: 'POST', query: {stationId: 'US0000'}}, post); assert.equal(post.code, 405);
});

test('all payment switches, form switch and idle settings survive save/read and remain separate from rates', async () => {
  const h = harness(), snapshot = await h.read(), profile = structuredClone(snapshot.profile), prices = structuredClone(h.kiosk.pricing);
  profile.paymentMethods = {applePay: false, googlePay: true, card: false}; profile.customerForm.enabled = false;
  profile.helpUrl = 'https://chargerentstations.com/help/chargerent?source=station_qr';
  profile.inactivity = {enabled: true, timeoutSeconds: 180, warningSeconds: 20, redirectUrl: 'https://charge.rent/en/events'};
  const saved = await h.save(snapshot, profile), output = await h.service.publicPage('US0000');
  assert.deepEqual(output.profile.paymentMethods, profile.paymentMethods); assert.equal(output.profile.customerForm.enabled, false);
  assert.equal(output.profile.inactivity.timeoutSeconds, 180); assert.equal(new URL(output.supportUrl).searchParams.get('source'), 'qr_landing_page');
  assert.deepEqual(h.db.rows.get('kiosks/fixture-us').pricing, prices);
  const allOff = structuredClone(saved.profile); allOff.paymentMethods = {applePay: false, googlePay: false, card: false}; await h.save(saved, allOff);
  assert.deepEqual((await h.service.publicPage('US0000')).profile.paymentMethods, allOff.paymentMethods);
});

test('legacy profiles upgrade without losing branding or acquiring caller-supplied new policy fields', async () => {
  const {defaultQrProfile, normalizeQrProfile} = await import('./qrCheckoutProfile.mjs');
  const legacy = defaultQrProfile(); legacy.schemaVersion = 1;
  for (const key of ['paymentMethods', 'customerForm', 'helpUrl', 'inactivity','appearance','completion','termsUrl']) delete legacy[key];
  delete legacy.text.fr; for(const lang of ['en','es']) for(const key of Object.keys(legacy.text[lang])) if(!['headline','introduction','buttonLabel','returnInstructions'].includes(key)) delete legacy.text[lang][key];
  legacy.text.en.headline = 'Existing saved headline';
  const upgraded = normalizeQrProfile(legacy);
  assert.equal(upgraded.schemaVersion, 3); assert.equal(upgraded.text.en.headline, legacy.text.en.headline);
  assert.equal(upgraded.customerForm.enabled, true); assert.equal(upgraded.inactivity.timeoutSeconds, 30);
  assert.throws(() => normalizeQrProfile({...legacy, paymentMethods: {card: false}}));
});

test('help URLs use the published help landing attribution and current client-specific terms', async () => {
  const {defaultQrProfile, resolveQrHelpUrl, resolveQrTermsUrl} = await import('./qrCheckoutProfile.mjs');
  const p = defaultQrProfile(); const first = new URL(resolveQrHelpUrl(p.helpUrl, 'US0000', 'es', 'VENUE'));
  assert.equal(first.origin, 'https://chargerentstations.com'); assert.equal(first.pathname, '/help/chargerent');
  for (const [key, value] of Object.entries({source: 'qr_landing_page', stationid: 'US0000', lang: 'es', phone: 'US', brand: 'chargerent', client: 'VENUE'})) assert.equal(first.searchParams.get(key), value, key);
  const edited = new URL(resolveQrHelpUrl('https://chargerentstations.com/help/chargerent?source=website&stationid=US9999&client=OLD', 'US0000', 'en', 'CURRENT'));
  assert.equal(edited.searchParams.get('source'), 'qr_landing_page'); assert.equal(edited.searchParams.get('stationid'), 'US0000'); assert.equal(edited.searchParams.get('client'), 'CURRENT');
  const terms = new URL(resolveQrTermsUrl('US0000', 'es', 'CURRENT')); assert.equal(terms.pathname, '/help/terms'); assert.equal(terms.searchParams.get('client'), 'CURRENT');
  const noClient = new URL(resolveQrTermsUrl('US0000')); assert.equal(noClient.searchParams.has('client'), false);
  const unassigned = new URL(resolveQrHelpUrl('https://chargerentstations.com/help/chargerent?client=OLD', 'US0000', 'en', ''));
  assert.equal(unassigned.searchParams.has('client'), false);
});

test('payment-method filtering and customer-data gating work for every switch combination', async () => {
  const {defaultQrProfile, enabledQrPaymentMethods, normalizeQrCustomerDetails} = await import('./qrCheckoutProfile.mjs');
  const profile = defaultQrProfile();
  for (let bits = 0; bits < 8; bits++) {
    profile.paymentMethods = {applePay: Boolean(bits & 1), googlePay: Boolean(bits & 2), card: Boolean(bits & 4)};
    assert.deepEqual(enabledQrPaymentMethods(profile), ['apple_pay', 'google_pay', 'card'].filter((_, i) => bits & (1 << i)));
  }
  const details = {firstName: 'Sample', lastName: 'Guest', email: 'sample@example.com', phone: '+1 (555) 123-4567'};
  assert.deepEqual(normalizeQrCustomerDetails(profile, details), details);
  assert.equal(normalizeQrCustomerDetails(profile, {...details, phone: '+44 20 7946 0123'}).phone, '+44 20 7946 0123');
  for (const patch of [{firstName: ''}, {lastName: ''}, {email: 'invalid'}, {phone: '123'}, {phone: 'not-a-number'}, {firstName: 'first\nsecond'}]) assert.throws(() => normalizeQrCustomerDetails(profile, {...details, ...patch}));
  assert.throws(() => normalizeQrCustomerDetails(profile, {...details, cardNumber: 'not-collected'}));
  profile.customerForm.enabled = false; assert.equal(normalizeQrCustomerDetails(profile, {ignored: 'never-collected'}), null);
});

test('inactivity counts elapsed wall time, resets after activity, warns, expires and defers during checkout', async () => {
  const {defaultQrProfile, qrInactivityState} = await import('./qrCheckoutProfile.mjs'); const config = defaultQrProfile().inactivity;
  assert.deepEqual(qrInactivityState(config, 1000, 1000), {phase: 'active', remainingSeconds: 30});
  assert.deepEqual(qrInactivityState(config, 1000, 21000), {phase: 'warning', remainingSeconds: 10});
  assert.deepEqual(qrInactivityState(config, 1000, 31000), {phase: 'expired', remainingSeconds: 0});
  assert.equal(qrInactivityState(config, 31000, 31000).phase, 'active');
  assert.equal(qrInactivityState(config, 1000, 500000, true).phase, 'deferred');
  assert.equal(qrInactivityState({...config, enabled: false}, 1000, 500000).phase, 'disabled');
});

test('help and redirect URLs reject executable/private destinations and invalid timeout policy', async () => {
  const {defaultQrProfile, normalizeQrProfile} = await import('./qrCheckoutProfile.mjs');
  for (const value of ['javascript:alert(1)', 'http://example.com/', 'https://127.0.0.1/', 'https://name:password@example.com/', 'https://example.com/?session={rentalToken}']) {
    const profile = defaultQrProfile(); profile.helpUrl = value; assert.throws(() => normalizeQrProfile(profile));
    profile.helpUrl = defaultQrProfile().helpUrl; profile.inactivity.redirectUrl = value; assert.throws(() => normalizeQrProfile(profile));
  }
  for (const patch of [{timeoutSeconds: 0}, {timeoutSeconds: 8000}, {warningSeconds: 30}, {timeoutSeconds: '30'}, {enabled: 'true'}]) {
    const profile = defaultQrProfile(); Object.assign(profile.inactivity, patch); assert.throws(() => normalizeQrProfile(profile));
  }
});


test('Canadian drafts and public CAD presentation are isolated from US defaults and never enable US payments',async()=>{
 const h=harness(); const {yyzQrProfile}=await import('./qrCheckoutProfile.mjs');
 const ca=structuredClone(h.kiosk);Object.assign(ca,{stationid:'CA8000',provisionid:'fixture-ca'});ca.info.country='CA';ca.pricing.currency='CAN';
 h.db.rows.set('kiosks/fixture-ca',ca);
 const us=await h.read('client','DEMO');const usSaved=await h.save(us,us.profile);
 const selection={scope:'client',targetId:'DEMO',country:'CA'};const snap=await h.service.read(selection,chargerent);
 await h.service.save({...selection,useDefaults:false,profile:yyzQrProfile(),expectedVersion:snap.version,expectedBindingHash:snap.bindingHash,expectedDefaultsHash:snap.defaultsHash},chargerent);
 const page=await h.service.publicPage('CA8000');assert.equal(page.station.pricing.currency,'cad');assert.equal(page.checkoutEnabled,false);assert.deepEqual(page.profile.languages,['en','fr']);
 assert.equal(new URL(page.supportUrl).searchParams.get('phone'),'CA');
 assert.deepEqual((await h.read('client','DEMO')).profile,usSaved.profile);
 assert.equal((await h.service.publicPage('US0000')).profile.appearance.layout,'modern');
 assert.deepEqual(h.db.rows.get('kiosks/fixture-ca'),ca);
 ca.info.country='US';await assert.rejects(h.service.publicPage('CA8000'),{code:'failed-precondition'});
});

test('schema-2 profiles retain every saved choice and reject injected parity settings during migration',async()=>{
 const {defaultQrProfile,normalizeQrProfile}=await import('./qrCheckoutProfile.mjs');const old=defaultQrProfile();old.schemaVersion=2;
 for(const key of ['appearance','completion','termsUrl'])delete old[key];delete old.text.fr;
 for(const lang of ['en','es'])for(const key of Object.keys(old.text[lang]))if(!['headline','introduction','buttonLabel','returnInstructions'].includes(key))delete old.text[lang][key];
 old.logoAlt='Saved brand';old.customerForm.enabled=false;old.showFaq=false;old.text.es.headline='Saved Spanish';
 const p=normalizeQrProfile(old);assert.equal(p.logoAlt,'Saved brand');assert.equal(p.text.es.headline,'Saved Spanish');assert.equal(p.customerForm.enabled,false);assert.equal(p.showFaq,false);assert.equal(p.appearance.layout,'modern');assert.deepEqual(p.languages,['en','es']);
 assert.throws(()=>normalizeQrProfile({...old,completion:{autoRedirect:true}}));
});

test('completion automation requires confirmed dispense, a real receipt link, and remains inert in previews',async()=>{
 const {yyzQrProfile,qrCompletionAction,normalizeQrProfile}=await import('./qrCheckoutProfile.mjs');const p=yyzQrProfile();
 for(const state of ['creating','checkout_open','dispatching','verification_pending','failed','canceled','expired','cleanup_pending'])assert.equal(qrCompletionAction(p,{state,receiptUrl:'https://charge.rent/r/receipt/example'}),null);
 assert.equal(qrCompletionAction(p,{state:'rented'}),null);
 const r={state:'rented',receiptUrl:'https://charge.rent/r/receipt/example'};assert.equal(qrCompletionAction(p,r).kind,'receipt');assert.equal(qrCompletionAction(p,r,true),null);
 for(const patch of [{receiptDelaySeconds:0},{autoRedirect:'true'},{redirectUrl:'javascript:alert(1)'},{promotionUrl:'https://127.0.0.1/'}])assert.throws(()=>normalizeQrProfile({...p,completion:{...p.completion,...patch}}));
});

test('YYZ preview uses each saved CAD offer and never changes pricing, hardware or US profiles', async () => {
  const h = harness(), {yyzKiosk} = require('./testsupport/yyzKiosk');
  const ca = yyzKiosk(), second = yyzKiosk('CA8007', 'fixture-ca2');
  second.pricing.buyprice = second.pricing.authamount = 40;
  ca.admin = {pin: 'private'}; ca.mobileCheckout.mqttModules = [{password: 'private'}];
  h.db.rows.set('kiosks/fixture-ca', ca); h.db.rows.set('kiosks/fixture-ca2', second);
  const before = structuredClone([...h.db.rows]);
  const read = await h.service.read({scope: 'client', targetId: 'SDI', country: 'CA'}, chargerent);
  assert.equal(read.previewStations.length, 2);
  assert.equal(read.previewStations[0].clientId, 'SDI');
  assert.deepEqual(read.previewStations[0].pricing, {currency: 'cad', hourlyCents: null, capCents: 3500,
    authorizationCents: 3500, authorizationOnly: true, overdueDays: 1, taxRate: 0, tiers: [{minutes: 1440, cents: 0}]});
  assert.equal(read.previewStations[1].pricing.capCents, 4000);
  assert.equal(read.previewStations[1].stationId, 'CA8007');
  assert.equal(JSON.stringify(read).includes('private'), false);
  assert.equal((await h.service.publicPage('US0000')).station.pricing.hourlyCents, 300);
  assert.deepEqual([...h.db.rows], before);
  ca.pricing.rate = [];
  const invalid = await h.service.read({scope: 'station', targetId: 'CA8000'}, chargerent);
  assert.equal(invalid.previewStations[0].pricing, null);
});

test('YYZ free-day presentation is opt-in and existing schema-3 profiles retain their rate table', async () => {
  const {defaultQrProfile, normalizeQrProfile, yyzQrProfile} = await import('./qrCheckoutProfile.mjs');
  const existing = defaultQrProfile(); delete existing.appearance.pricingDisplay;
  assert.equal(normalizeQrProfile(existing).appearance.pricingDisplay, 'rate-table');
  assert.equal(yyzQrProfile().appearance.pricingDisplay, 'free-day');
  existing.appearance.pricingDisplay = 'invented-prices';
  assert.throws(() => normalizeQrProfile(existing), /rate presentation/);
});

test('confirmed rental help carries the public reference and matching proof while prepayment links stay station-only', async () => {
  const {resolveQrRentalHelpUrl, defaultQrProfile} = await import('./qrCheckoutProfile.mjs');
  const base=defaultQrProfile().helpUrl;
  const paid={state:'verification_pending',paymentConfirmed:true,customerReference:'R0000123',
    supportUrl:'https://chargerentstations.com/help/chargerent?stationid=CA8000&client=SDI&ref=R0000123#support=h1.example-proof'};
  const url=new URL(resolveQrRentalHelpUrl(base,'CA8000','fr','SDI',paid));
  for(const [key,value]of Object.entries({source:'qr_landing_page',brand:'chargerent',phone:'CA',stationid:'CA8000',client:'SDI',lang:'fr',ref:'R0000123'}))assert.equal(url.searchParams.get(key),value);
  assert.equal(url.hash,'#support=h1.example-proof');
  assert.equal(new URL(resolveQrRentalHelpUrl(base,'CA8000','fr','NEW OWNER',paid)).searchParams.get('client'),'SDI');
  for(const state of ['creating','checkout_open','rented']){
    const unpaid=new URL(resolveQrRentalHelpUrl(paid.supportUrl,'CA8000','en','SDI',{...paid,state,paymentConfirmed:false}));
    assert.equal(unpaid.searchParams.has('ref'),false);assert.equal(unpaid.hash,'');
  }
  const legacy={...paid,state:'rented'};delete legacy.paymentConfirmed;
  assert.equal(new URL(resolveQrRentalHelpUrl(base,'CA8000','en','SDI',legacy)).searchParams.get('ref'),'R0000123');
  assert.equal(new URL(resolveQrRentalHelpUrl(base,'CA8000','en','SDI',{...paid,customerReference:'pi_private'})).searchParams.has('ref'),false);
  assert.equal(new URL(resolveQrRentalHelpUrl(base,'CA8000','en','SDI',{...paid,supportUrl:'not-a-url'})).searchParams.get('ref'),'R0000123');
  const custom=new URL(resolveQrRentalHelpUrl('https://partner.example/help#contact','CA8000','en','SDI',paid));
  assert.equal(custom.hash,'#contact');assert.equal(custom.searchParams.has('ref'),false);
});
