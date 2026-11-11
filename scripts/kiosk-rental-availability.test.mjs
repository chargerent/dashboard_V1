import assert from 'node:assert/strict';
import test from 'node:test';
import {normalizeKioskData} from '../src/utils/helpers.js';

const kiosk = {
  stationid: 'US8001', provisionid: 'local-fixture', count: 1, active: true,
  hardware: {type: 'CT12', vendor: 'lita', checkoutExecution: 'local'},
  modules: [{id: 'US8001m1', online: true, slots: [{position: 1, status: 1, sn: 'CHARGER001', batteryLevel: 100}]}],
};

test('a station disabled only through enabled=false offers Enable and has zero rentable stock on the dashboard', () => {
  const [disabled] = normalizeKioskData([{...kiosk, enabled: false}]);
  assert.equal(disabled.disabled, true);
  assert.equal(disabled.count, 0);
  assert.equal(disabled.modules[0].slots[0].sn, 'CHARGER001');
  const [enabled] = normalizeKioskData([{...kiosk, enabled: true, disabled: false}]);
  assert.equal(enabled.disabled, false);
  assert.equal(enabled.count, 1);
});

test('a local disabled flag blocks rentable stock independently and legacy station state is preserved', () => {
  assert.equal(normalizeKioskData([{...kiosk, enabled: true, disabled: true}])[0].count, 0);
  const [legacy] = normalizeKioskData([{...kiosk, hardware: {type: 'CK30'}, enabled: false}]);
  assert.equal(legacy.disabled, undefined);
  assert.equal(legacy.count, 1);
});
