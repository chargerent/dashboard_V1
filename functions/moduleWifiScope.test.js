const test = require('node:test'), assert = require('node:assert/strict');
const {selectModuleWifiTargets, moduleWifiPersistence} = require('./moduleWifiScope');
const kiosk = {provisionid: 'fixture', info: {client: 'CLIENT'}, clientAssignment: {version: 2}, modules: [{id: 'one'}, {id: 'two'}]};
const command = {wifiScope: 'module', wifiScopeVersion: 1, _moduleWifiScoped: true, moduleid: 'two', provisionid: 'fixture', expectedClientId: 'CLIENT', expectedAssignmentVersion: 2, expectedModuleIds: ['one', 'two']};
test('single-module selection never falls back to station-wide publishing', () => {
  assert.deepEqual(selectModuleWifiTargets(kiosk, command).moduleids, ['two']);
  assert.deepEqual(selectModuleWifiTargets(kiosk, {...command, wifiScope: 'all'}).moduleids, ['one', 'two']);
  assert.throws(() => selectModuleWifiTargets(kiosk, {...command, moduleid: 'missing'}), /no longer/);
  assert.throws(() => selectModuleWifiTargets(kiosk, {...command, _moduleWifiScoped: false}), /module-specific/);
  assert.throws(() => selectModuleWifiTargets(kiosk, {...command, expectedAssignmentVersion: 1}), /assignment/);
  assert.throws(() => selectModuleWifiTargets(kiosk, {...command, expectedModuleIds: ['two']}), /assignment/);
});
test('per-module persistence leaves station and other module credentials untouched', () => {
  const patch = moduleWifiPersistence({...selectModuleWifiTargets(kiosk, command), ssid: 'New network', password: 'fixture-only'});
  assert.deepEqual(Object.keys(patch).sort(), ['moduleWifi.two', 'updatedAt']);
  assert.equal(patch['moduleWifi.two'].name, 'New network');
});
test('all-module persistence also updates the common station defaults', () => {
  const patch = moduleWifiPersistence({...selectModuleWifiTargets(kiosk, {...command, wifiScope: 'all'}), ssid: 'New network', password: 'fixture-only'});
  assert.equal(patch['moduleWifi.one'].name, 'New network');
  assert.equal(patch['moduleWifi.two'].name, 'New network');
  assert.equal(patch['wifi.name'], 'New network');
  assert.equal(patch['wifi.password'], 'fixture-only');
});
test('the legacy all-module command remains compatible', () => {
  assert.deepEqual(selectModuleWifiTargets(kiosk, {}).moduleids, ['one', 'two']);
});
