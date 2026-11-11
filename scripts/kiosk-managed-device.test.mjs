import test from 'node:test';
import assert from 'node:assert/strict';
import {managedDeviceKind, resolveKioskManagedDevice, deviceManagementTab} from '../src/utils/kioskManagedDevice.js';
import {normalizePhoneDevice} from '../src/utils/phoneControl.js';

test('uses the same explicit device classification for assignments and status, never battery data', () => {
  for (const value of [null, {}, {inventory: {batteryPercent: 50, batteryCharging: true}}, {deviceKind: 'future_device'}]) {
    assert.equal(managedDeviceKind(value), 'unknown');
    assert.equal(normalizePhoneDevice(value).deviceKind, 'unknown');
  }
  for (const value of [{deviceKind: 'integrated_kiosk'}, {inventory: {deviceKind: 'media_kiosk'}}, {deviceKind: 'managed_phone', inventory: {deviceKind: 'media_kiosk'}}]) {
    assert.equal(managedDeviceKind(value), 'integrated_kiosk');
    assert.equal(normalizePhoneDevice(value).deviceKind, 'integrated_kiosk');
  }
  assert.equal(managedDeviceKind({deviceKind: 'managed_phone'}), 'managed_phone');
});

test('a saved assignment without status stays neutral and an unassigned station stays empty', () => {
  const assignment = Object.freeze({stationId: 'US8010', deviceId: 'controller'});
  assert.equal(resolveKioskManagedDevice(assignment, null).deviceKind, 'unknown');
  assert.equal(resolveKioskManagedDevice(null, null), null);
  assert.equal(resolveKioskManagedDevice({...assignment, deviceKind: 'integrated_kiosk'}, null).deviceKind, 'integrated_kiosk');
  assert.deepEqual(assignment, {stationId: 'US8010', deviceId: 'controller'});
});

test('rejects stale status belonging to the previous assigned phone', () => {
  const status = {id: 'old-phone', deviceKind: 'managed_phone', inventory: {batteryPercent: 87}};
  const result = resolveKioskManagedDevice({deviceId: 'new-controller'}, status);
  assert.equal(result.deviceKind, 'unknown');
  assert.equal(result.inventory, undefined);
});

test('retains matching phone status and typed assignment fallbacks', () => {
  const phone = normalizePhoneDevice({deviceKind: 'managed_phone', inventory: {batteryPercent: 77}}, 'phone');
  assert.equal(resolveKioskManagedDevice({deviceId: 'phone'}, phone).inventory.batteryPercent, 77);
  assert.equal(resolveKioskManagedDevice({deviceId: 'controller', deviceKind: 'integrated_kiosk'}, {id: 'controller'}).deviceKind, 'integrated_kiosk');
});

test('controller shortcuts open apps and phone shortcuts open phones', () => {
  assert.equal(deviceManagementTab('integrated_kiosk', 'US8010'), 'apps');
  assert.equal(deviceManagementTab('managed_phone', 'CA0007'), 'phones');
  assert.equal(deviceManagementTab('', ''), 'apps');
});
