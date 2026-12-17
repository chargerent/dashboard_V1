import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applyDashboardAssignedStationId,
  isAiBoothProvision,
  buildProvisionPayload,
  normalizeProvisionFieldValue,
  normalizeProvisionCountry,
  provisionCurrencyForCountry,
} from '../src/utils/provisioning.js';

test('regular kiosk provisioning leaves station ID assignment to the server', () => {
  const pendingKiosk = {
    provisionid: 'id-1234567890',
    hardware: { type: 'CT10' },
  };

  assert.equal(isAiBoothProvision(pendingKiosk), false);
  assert.deepEqual(
    applyDashboardAssignedStationId(
      { provisionid: pendingKiosk.provisionid, stationid: 'US8000' },
      pendingKiosk,
      'US8000',
    ),
    { provisionid: pendingKiosk.provisionid },
  );
});

test('AI booth provisioning retains its dashboard-assigned station ID', () => {
  const pendingBooth = {
    provisionid: 'aid-1234567890',
    hardware: { type: 'CA36' },
  };

  assert.equal(isAiBoothProvision(pendingBooth), true);
  assert.deepEqual(
    applyDashboardAssignedStationId(
      { provisionid: pendingBooth.provisionid },
      pendingBooth,
      'US9000',
    ),
    { provisionid: pendingBooth.provisionid, stationid: 'US9000' },
  );
});

test('country choices use the matching kiosk currency and station prefix', () => {
  for (const [country, prefix, currency, symbol] of [
    ['US', 'US', 'US', '$'], ['Canada', 'CA', 'CAN', '$'], ['France', 'FR', 'EUR', '€'],
  ]) {
    assert.equal(normalizeProvisionCountry(country), prefix);
    assert.deepEqual(provisionCurrencyForCountry(country), {currency, symbol});
  }
});

test('case-sensitive provisioning values survive edits and hardware mode stays uppercase', () => {
  for (const mode of ['ui', 'media']) assert.equal(normalizeProvisionFieldValue('ui', 'mode', mode), mode.toUpperCase());
  assert.equal(normalizeProvisionFieldValue('ui', 'mode', 'UI'), 'UI');
  assert.equal(normalizeProvisionFieldValue('hardware', 'mode', 'live'), 'LIVE');
  assert.equal(normalizeProvisionFieldValue('hardware', 'audio', 'off'), 'off');
  assert.equal(normalizeProvisionFieldValue('hardware', 'quarantine.unit', 'hours'), 'hours');
  assert.equal(normalizeProvisionFieldValue('hardware', 'server', 'chargerent.io'), 'chargerent.io');
  assert.equal(normalizeProvisionFieldValue('hardware', 'serialPort', '/dev/ttyS1'), '/dev/ttyS1');
});

const frenchKiosk = () => ({
  provisionid: 'id-1234567890', stationid: 'US0943',
  hardware: {type: 'CK30', modversion: '2.0', audio: 'ON', quarantine: {unit: 'MIN'}},
  info: {country: 'France'}, ui: {mode: 'UI'},
  pricing: {currency: 'EUR', symbol: '€', text: 'PURCHASE - MIXED DAY', authamount: 5, initialperiod: 2, dailyprice: 10, overdue: 7, rate: [{time: 99, price: 99}]},
});

test('French V1 confirmation contains the complete request and recalculated rate tiers', () => {
  const form = frenchKiosk();
  const payload = buildProvisionPayload(form, form, 'FR8000');
  assert.equal(payload.info.country, 'FR');
  assert.equal(payload.pricing.currency, 'EUR');
  assert.equal(payload.ui.mode, 'UI');
  assert.equal(payload.hardware.audio, 'on');
  assert.equal(payload.hardware.quarantine.unit, 'min');
  assert.deepEqual(payload.pricing.rate, [{time: 120, price: 5}, {time: 1440, price: 10}]);
  assert.deepEqual(payload.modules, {});
  assert.equal(Object.hasOwn(payload, 'stationid'), false);
  assert.equal(Object.hasOwn(payload.hardware, 'modversion'), false);
  assert.equal(Object.hasOwn(payload, 'wifi'), false);
  assert.equal(form.ui.mode, 'UI');
  assert.equal(form.hardware.modversion, '2.0');
  assert.deepEqual(form.pricing.rate, [{time: 99, price: 99}]);
});

test('V2 defaults and AI booth ID allocation are retained in the reviewed payload', () => {
  const form = frenchKiosk();
  form.hardware.type = 'CT12';
  assert.deepEqual(buildProvisionPayload(form, form).wifi, {name: 'powerbank', password: '123456789'});
  form.provisionid = 'aid-1234567890'; form.hardware.type = 'CA36';
  assert.equal(buildProvisionPayload(form, form, 'FR9000').stationid, 'FR9000');
});
