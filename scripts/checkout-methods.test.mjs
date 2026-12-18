import {test} from 'node:test';
import assert from 'node:assert/strict';
import {CHECKOUT_METHODS, normalizeCheckoutMethods, normalizePhoneReminders, normalizePricingUids, checkoutPricingDisabled, toggleCheckoutMethod, checkoutMethodsForStation, checkoutMethodsDraftKey, readCheckoutMethodsDraft, saveCheckoutMethodsDraft, stripeCheckoutBadges} from '../src/utils/checkoutMethods.js';
import {normalizeCheckoutPricing, pricingWithCheckoutMethods} from '../functions/checkoutMethods.mjs';
import {CARD_TERMINALS, cardTerminalForStation, hardwareForCardTerminal} from '../functions/cardTerminals.mjs';

const storage = () => {
  const values = new Map();
  return {getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value)};
};
test('credit card terminal is one validated model and its gateway projection preserves station identity', () => {
  for (const terminal of CARD_TERMINALS) {
    const pricing = normalizeCheckoutPricing({cardTerminal: terminal.id, dailyprice: 7});
    const hardware = hardwareForCardTerminal({gateway: 'OLD', sn: 'station-terminal-serial', cpu: 'station-cpu'}, pricing);
    assert.equal(hardware.gateway, terminal.gateway); assert.equal(hardware.cardTerminal, terminal.id);
    assert.equal(hardware.sn, 'station-terminal-serial'); assert.equal(hardware.cpu, 'station-cpu');
    assert.equal(cardTerminalForStation({pricing, hardware}), terminal.id);
  }
  for (const invalid of [null, ['p68', 'apollo'], 'unknown']) assert.throws(() => normalizeCheckoutPricing({cardTerminal: invalid}), /one valid/);
  assert.equal(cardTerminalForStation({hardware: {gateway: 'PAYTERP68'}}), 'p68');
  assert.equal(cardTerminalForStation({hardware: {gateway: 'STRIPE'}, paymentTerminal: {readerType: 'bbpos_wisepad3'}}), 'bbpos_wisepad3');
  assert.equal(cardTerminalForStation({hardware: {gateway: 'STRIPE'}}), '');
});
test('saved checkout selections project consistent station flags and never keep Button enabled alongside another method', () => {
  for (const methods of [['card'], ['phone'], ['barcode'], ['qr'], ['card', 'phone', 'barcode', 'qr'], ['button']]) {
    const next = pricingWithCheckoutMethods({offline: true, dailyprice: 7}, methods);
    assert.deepEqual(checkoutMethodsForStation(next), normalizeCheckoutMethods(methods));
    assert.equal(next.offline, methods.includes('button')); assert.equal(next.cardCheckout, methods.includes('card'));
    assert.equal(next.barcodeCheckout, methods.includes('barcode')); assert.equal(next.phoneCheckout, methods.includes('phone')); assert.equal(next.qrCheckout, methods.includes('qr'));
    assert.equal(next.dailyprice, 7);
  }
  assert.throws(() => normalizeCheckoutPricing({checkoutMethods: ['button', 'phone']}));
  assert.throws(() => normalizeCheckoutPricing({text: 'EVENT - COMP', checkoutMethods: ['card', 'barcode']}), /Event Comp/);
});

test('Stripe badges distinguish explicit QR, M2 and BBPOS selections', () => {
  const hardware = {gateway: 'STRIPE'};
  assert.deepEqual(stripeCheckoutBadges({hardware, pricing: {checkoutMethods: ['qr'], cardTerminal: 'stripe_m2'}}), ['qr']);
  assert.deepEqual(stripeCheckoutBadges({pricing: {checkoutMethods: ['qr']}}), ['qr']);
  assert.deepEqual(stripeCheckoutBadges({
    hardware, pricing: {checkoutMethods: ['card'], cardTerminal: 'stripe_m2', webapp: true},
    mobileCheckout: {enabled: true}, ctf7Checkout: {enabled: true, channel: 'web-qr'},
  }), ['stripe_m2']);
  assert.deepEqual(stripeCheckoutBadges({
    hardware, pricing: {checkoutMethods: ['card']}, paymentTerminal: {readerType: 'bbpos_wisepad3'},
  }), ['bbpos_wisepad3']);
  assert.deepEqual(stripeCheckoutBadges({
    hardware, pricing: {checkoutMethods: ['card', 'qr'], cardTerminal: 'stripe_m2'},
  }), ['qr', 'stripe_m2']);
  for (const methods of [['button'], ['barcode'], ['rfid'], ['phone']]) {
    assert.deepEqual(stripeCheckoutBadges({hardware, pricing: {checkoutMethods: methods, cardTerminal: 'stripe_m2'}}), []);
  }
});

test('Stripe badges keep legacy reader and QR evidence without treating a gateway or webapp flag as QR', () => {
  const hardware = {gateway: 'STRIPE'};
  assert.deepEqual(stripeCheckoutBadges({hardware, pricing: {webapp: true}}), ['stripe']);
  assert.deepEqual(stripeCheckoutBadges({hardware: {...hardware, cardTerminal: 'stripe_m2'}}), ['stripe_m2']);
  assert.deepEqual(stripeCheckoutBadges({pricing: {qrCheckout: true}}), ['qr']);
  assert.deepEqual(stripeCheckoutBadges({mobileCheckout: {enabled: true}}), ['qr']);
  assert.deepEqual(stripeCheckoutBadges({ctf7Checkout: {enabled: true, channel: 'web-qr'}}), ['qr']);
  assert.deepEqual(stripeCheckoutBadges({hardware, pricing: {checkoutMethods: null}}), ['stripe']);
  assert.deepEqual(stripeCheckoutBadges({hardware, pricing: {cardTerminal: 'unknown'}}), ['stripe']);
  assert.deepEqual(stripeCheckoutBadges({hardware: {gateway: 'PAYTERP68'}, pricing: {checkoutMethods: ['card']}}), []);
});

test('all thirty-two allowed selections are canonical and invalid or mixed Button choices fail', () => {
  const combinations = Array.from({length: 31}, (_, index) => CHECKOUT_METHODS.filter(method => method !== 'button').filter((method, bit) => (index + 1) & (1 << bit)));
  combinations.push(['button']);
  for (const methods of combinations) assert.deepEqual(normalizeCheckoutMethods([...methods].reverse()), methods);
  for (const invalid of [[], ['card', 'card'], ['button', 'phone'], ['cash'], 'card', null]) assert.throws(() => normalizeCheckoutMethods(invalid));
  assert.equal(normalizeCheckoutMethods(undefined), undefined);
});
test('pricing is disabled only for Button, Barcode and RFID selections while rates and approved UIDs are retained', () => {
  for (const methods of [['button'], ['barcode'], ['rfid'], ['barcode', 'rfid']]) {
    const next = pricingWithCheckoutMethods({dailyprice: 9, buyprice: 50, uids: ['0000ABCD']}, methods);
    assert.equal(checkoutPricingDisabled(next), true); assert.equal(next.dailyprice, 9); assert.equal(next.buyprice, 50);
    assert.deepEqual(next.uids, ['0000ABCD']); assert.equal(next.rfidCheckout, methods.includes('rfid'));
  }
  for (const methods of [['card'], ['phone'], ['qr'], ['card', 'rfid'], ['phone', 'barcode'], ['qr', 'barcode', 'rfid']]) assert.equal(checkoutPricingDisabled(pricingWithCheckoutMethods({}, methods)), false);
  const uids = normalizePricingUids({'0': '00000001', '8': '000000AA', '12': '000000BB'});
  assert.equal(uids.length, 13); assert.equal(uids[0], '00000001'); assert.equal(uids[12], '000000BB');
  assert.deepEqual(normalizeCheckoutPricing({checkoutMethods: ['rfid'], uids}).uids, uids);
  assert.equal(checkoutPricingDisabled({}, {gateway: 'RFID'}), true);
});

test('Button stays exclusive and toggles always retain a choice', () => {
  assert.deepEqual(toggleCheckoutMethod(['card', 'barcode', 'phone', 'qr'], 'button'), ['button']);
  assert.deepEqual(toggleCheckoutMethod(['button'], 'qr'), ['qr']);
  assert.deepEqual(toggleCheckoutMethod(['card'], 'card'), ['card']);
  assert.deepEqual(toggleCheckoutMethod(['button'], 'button'), ['button']);
  assert.deepEqual(toggleCheckoutMethod(['phone', 'qr'], 'phone'), ['qr']);
  assert.throws(() => toggleCheckoutMethod(['card'], 'cash'));
});

test('initial cards reflect existing station settings without changing them', () => {
  const pricing = {phoneCheckout: true, cardCheckout: false, dailyprice: 12, touch: false};
  const before = structuredClone(pricing);
  assert.deepEqual(checkoutMethodsForStation(pricing), ['phone']);
  assert.deepEqual(pricing, before);
  assert.deepEqual(checkoutMethodsForStation({phoneCheckout: true}), ['card', 'phone']);
  assert.deepEqual(checkoutMethodsForStation({offline: true}), ['button']);
  assert.deepEqual(checkoutMethodsForStation(), ['card']);
  assert.deepEqual(checkoutMethodsForStation({barcodeCheckout: true}), ['card', 'barcode']);
  assert.deepEqual(checkoutMethodsForStation({barcodeCheckout: true, cardCheckout: false}), ['barcode']);
  assert.deepEqual(checkoutMethodsForStation({barcodeCheckout: true, phoneCheckout: true}), ['card', 'barcode', 'phone']);
});

test('local drafts persist independently for each user and client, with guest-scans-kiosk QR semantics', () => {
  const local = storage(), key = checkoutMethodsDraftKey('admin', 'client');
  saveCheckoutMethodsDraft(local, key, {methods: ['qr', 'card'], phoneReminders: {enabled: false, hours: [24, 6]}});
  assert.deepEqual(readCheckoutMethodsDraft(local, key), {methods: ['card', 'qr'], phoneReminders: {enabled: false, hours: [6, 24]}});
  assert.equal(JSON.parse(local.getItem(key)).qrFlow, 'guest_scans_kiosk');
  assert.equal(readCheckoutMethodsDraft(local, checkoutMethodsDraftKey('admin', 'other')), undefined);
  assert.equal(readCheckoutMethodsDraft(local, checkoutMethodsDraftKey('other-admin', 'client')), undefined);
  assert.notEqual(checkoutMethodsDraftKey('a:b', 'c'), checkoutMethodsDraftKey('a', 'b:c'));
});

test('invalid and unavailable local drafts never masquerade as saved selections', () => {
  const local = storage();
  for (const invalid of ['invalid JSON', JSON.stringify({version: 2, methods: ['card']}), JSON.stringify({version: 1, qrFlow: 'guest_scans_kiosk', methods: ['card', 'button']})]) {
    local.setItem('key', invalid);
    assert.throws(() => readCheckoutMethodsDraft(local, 'key'));
  }
  assert.throws(() => saveCheckoutMethodsDraft(local, 'key', undefined));
  assert.throws(() => saveCheckoutMethodsDraft({setItem: () => {throw new Error('Unavailable');}}, 'key', {methods: ['card']}), /Unavailable/);
});

test('reminders default to two hours for both new and previously saved local checkout selections', () => {
  assert.deepEqual(normalizePhoneReminders(), {enabled: true, hours: [2]});
  const local = storage();
  local.setItem('key', JSON.stringify({version: 1, methods: ['phone'], qrFlow: 'guest_scans_kiosk'}));
  assert.deepEqual(readCheckoutMethodsDraft(local, 'key'), {methods: ['phone'], phoneReminders: {enabled: true, hours: [2]}});
});

test('reminder choices permit every nonempty timing combination and preserve times when switched off', () => {
  for (const hours of [[2], [6], [24], [2, 6], [2, 24], [6, 24], [2, 6, 24]]) {
    for (const enabled of [true, false]) assert.deepEqual(normalizePhoneReminders({enabled, hours: [...hours].reverse()}), {enabled, hours});
  }
  for (const invalid of [null, {enabled: true, hours: []}, {enabled: 'true', hours: [2]}, {enabled: true, hours: [3]}, {enabled: true, hours: [2, 2]}]) {
    assert.throws(() => normalizePhoneReminders(invalid));
  }
});
