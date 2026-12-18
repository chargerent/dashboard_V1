import assert from 'node:assert/strict';
import test from 'node:test';
import {createRequire} from 'node:module';
import {resolveStationCheckoutConfiguration, stationForLegacyCheckout} from './stationCheckoutConfiguration.mjs';

const {resolveLocalOffer} = createRequire(import.meta.url)('./localStationBackend');
const installation = {stationId: 'US9999', stripeMode: 'live', stripeAccountCountry: 'US'};
const local = (pricing = {}, hardware = {}) => ({
  stationid: 'US9999',
  active: true,
  hardware: {gateway: 'STRIPE', gatewayoptions: 'INITIALPRICE', checkoutExecution: 'local',
    billingOwner: 'local_station_v1', vendor: 'besiter', ...hardware},
  pricing: {text: 'EVENT - SIMPLE', currency: 'USD', authamount: 2, dailyprice: 0, buyprice: 35,
    initialperiod: 24, overdue: 1, rate: [{time: 1440, price: 0}], webapp: true, ...pricing},
});
const byMethod = config => Object.fromEntries(config.routes.map(({method, status}) => [method, status]));
const check = (method, adapter, status = 'configured') => ({method, adapter, status, reason: 'Test evidence'});

test('separates a Stripe reader from a commissioned phone QR checkout', () => {
  const station = local({touch: false});
  const reader = resolveStationCheckoutConfiguration(station, [check('card', 'Local station')]);
  assert.deepEqual(byMethod(reader), {card: 'configured'});
  assert.equal(reader.policy.touch, false);
  const unverified = resolveStationCheckoutConfiguration({stationid: 'CA9999', active: true,
    hardware: {gateway: 'STRIPE'}, pricing: {webapp: true}});
  assert.deepEqual(unverified.routes, []);
  const qr = resolveStationCheckoutConfiguration({stationid: 'CA9999', active: true,
    hardware: {gateway: 'STRIPE'}, pricing: {webapp: true}}, [check('qr', 'Canada QR', 'pilot')]);
  assert.deepEqual(byMethod(qr), {qr: 'pilot'});
});

test('keeps blocked station QR and hybrid selection separate from available routes', () => {
  const explicit = local({checkoutMethods: ['qr', 'card']});
  const config = resolveStationCheckoutConfiguration(explicit, [check('card', 'Local station')]);
  assert.deepEqual(byMethod(config), {card: 'configured', qr: 'blocked'});
  const disabled = resolveStationCheckoutConfiguration({...explicit, enabled: false}, [check('qr', 'US QR', 'blocked')]);
  assert.equal(disabled.newRentalsEnabledByStation, false);
  assert.equal(byMethod(disabled).qr, 'blocked');
});

test('retains observed conflicting routes for review and keeps scanner credentials distinct from phone QR', () => {
  const scanner = {stationid: 'FR9999', active: true,
    hardware: {gateway: 'SCANNER', gatewayoptions: 'CLOSEDLOOP'}, pricing: {webapp: true}};
  const config = resolveStationCheckoutConfiguration(scanner);
  assert.deepEqual(byMethod(config), {credential_scan: 'legacy'});
  assert.equal(config.policy.gatewayOption, 'CLOSEDLOOP');
  const conflict = resolveStationCheckoutConfiguration({...scanner, pricing: {checkoutMethods: ['card']}});
  assert.deepEqual(byMethod(conflict), {card: 'unverified', credential_scan: 'legacy'});
  assert.deepEqual(conflict.issues, ['existing-route-outside-method-list']);
});

test('keeps valid station override intent separate from the current published snapshot', () => {
  const station = {...local({touch: false}), clientSettingsOverrides: {pricing: {
    ...local().pricing, touch: true, checkoutMethods: ['barcode'], cardTerminal: 'stripe_m2',
  }}};
  const config = resolveStationCheckoutConfiguration(station, [check('card', 'Local station')]);
  assert.deepEqual(byMethod(config), {card: 'configured'});
  assert.equal(config.savedOverride.pricing.barcodeCheckout, true);
  assert.equal(config.savedOverride.pricing.touch, true);
  assert.equal(config.policy.touch, false);
  assert.deepEqual(stationForLegacyCheckout(station, config), station);
  assert.throws(() => stationForLegacyCheckout({...station, stationid: 'US9998'}, config));
  assert.throws(() => stationForLegacyCheckout({...station, provisionid: 'replacement'}, config));
  assert.throws(() => stationForLegacyCheckout({...station, pricing: {...station.pricing, touch: true}}, config));
});

test('preserves each payment contract in the current local offer resolver', () => {
  const cases = [
    {name: 'initial Event Simple hold', station: local({touch: false}), method: 'card', initialHold: true, amount: 200},
    {name: 'Event Comp', station: local({text: 'EVENT - COMP', stripeOfflinePayments: true}), method: 'card', initialHold: true, amount: 200, deferred: false},
    {name: 'deferred card', station: local({stripeOfflinePayments: true, stripeOfflineMaxPayment: 5, stripeOfflineMaxPending: 20}), method: 'card',
      initialHold: true, amount: 200, deferred: true},
    {name: 'free button', station: local({offline: true}), method: 'offline', amount: 0},
    {name: 'SMS approval', station: local({phoneCheckout: true, cardCheckout: false}), method: 'phone', amount: 0},
    {name: 'library approval', station: local({checkoutMethods: ['barcode'], barcodeCheckout: true, cardCheckout: false}), method: 'barcode', amount: 0},
  ];
  for (const {name, station, method, amount, initialHold, deferred} of cases) {
    const previous = resolveLocalOffer(installation, station);
    const config = resolveStationCheckoutConfiguration(station);
    const replay = resolveLocalOffer(installation, stationForLegacyCheckout(station, config));
    assert.deepEqual(replay, previous, name);
    assert.equal(replay.checkoutMethod, method, name);
    assert.equal(replay.paymentAmountCents, amount, name);
    assert.equal(replay.initialAuthorizationOnly, initialHold, name);
    if (deferred !== undefined) assert.equal(replay.stripeOfflinePayments, deferred, name);
  }
});

test('flags malformed or incompatible selections without converting legacy inputs', () => {
  const station = local({checkoutMethods: ['card', 'button'], stripeOfflinePayments: true, offline: true});
  const config = resolveStationCheckoutConfiguration(station);
  assert.deepEqual(config.issues, ['invalid-method-list', 'free-and-deferred-conflict']);
  assert.deepEqual(stationForLegacyCheckout(station, config), station);
  const rfid = resolveStationCheckoutConfiguration(local({checkoutMethods: ['rfid']}));
  assert.deepEqual(byMethod(rfid), {rfid: 'blocked'});
});
