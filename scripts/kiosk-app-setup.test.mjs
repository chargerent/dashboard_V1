import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizePhoneDevice} from '../src/utils/phoneControl.js';
import {findSetupDevice, setupDeviceChecks, setupPaymentProblem, setupStationMatches, setupStationProblem} from '../src/utils/kioskAppSetup.js';
const now = Date.now();
const enrollment = {enrollmentId: 'code-hash', expiresAt: now + 600000};
const setup = {connectionMode: 'direct', hardwareVendor: 'besiter', paymentTerminal: 'stripe_m2', stripeMode: 'test'};
function screen() {return normalizePhoneDevice({deviceId: 'screen', stationId: 'US8010', enrollmentState: 'enrolled', enrollmentId: 'code-hash', deviceKind: 'integrated_kiosk',
  lastSeenAt: now, inventoryAt: now, terminal: {enabled: true, state: 'ready', stationId: 'US8010', stripeMode: 'test', stripeReaderType: 'stripe_m2', installationId: 'a'.repeat(64)},
  inventory: {agentStationId: 'US8010', media: {moduleControl: {state: 'ready', hardwareVendor: 'besiter', inventoryFresh: true}},
    stripeTerminal: {configured: true, installationId: 'a'.repeat(64), stationId: 'US8010', stripeMode: 'test', readerType: 'stripe_m2', hardwareVendor: 'besiter', checkoutExecution: 'local', readerReady: true}}});}
test('station choices respect the connection, machine and market', () => {
  assert.equal(setupStationMatches({stationid: 'US8010', hardware: {vendor: 'besiter', checkoutExecution: 'local'}}, setup, 'US'), true);
  assert.equal(setupStationMatches({stationid: 'US8010'}, setup, 'US'), false);
  assert.equal(setupStationMatches({stationid: 'US8010'}, {...setup, connectionMode: 'remote'}, 'US'), true);
});
test('visible stations explain incompatibility or assignment and never change their configuration', () => {
  const kiosk={stationid:'US8013'};
  assert.match(setupStationProblem(kiosk,setup,'US'),/not configured.*Direct controller/);
  assert.equal(setupStationProblem(kiosk,{...setup,connectionMode:'remote'},'US'),'');
  assert.match(setupStationProblem(kiosk,setup,'US',true),/another screen/);
  assert.match(setupStationProblem({...kiosk,enabled:false},setup,'US'),/disabled/);
  assert.match(setupStationProblem({...kiosk,stationid:'FR8011'},setup,'US'),/FR.*market/);
  assert.match(setupStationProblem({...kiosk,hardware:{vendor:'lita'}},setup,'US'),/Lita/);
  assert.match(setupStationProblem({...kiosk,hardware:{checkoutExecution:'backend'}},setup,'US'),/Remote control/);
  assert.equal(setupStationProblem({...kiosk,hardware:{checkoutExecution:'local'}},setup,'US'),'');
  assert.deepEqual(kiosk,{stationid:'US8013'});
});
test('a different enrollment on the same station cannot complete this wizard', () => {
  const other = {...screen(), enrollmentId: 'another-code'};
  assert.equal(findSetupDevice([other], enrollment), null);
  assert.equal(findSetupDevice([screen()], enrollment).id, 'screen');
});
test('confirmation requires fresh screen, station, reader and module evidence', () => {
  const device = screen();
  assert.equal(setupDeviceChecks(device, setup, 'US8010', now, enrollment, 'US').every(check => check.ready), true);
  for (const change of [d => {d.inventoryAtMs = now - 600000;}, d => {d.inventory.agentStationId = 'US8012';}, d => {d.inventory.m2Terminal.readerReady = false;}, d => {d.inventory.media.moduleControl.inventoryFresh = false;}, d => {d.inventory.m2Terminal.readerType = 'bbpos_wisepad3';}, d => {d.assignmentTransition = {toStationId: 'US8010'};}, d => {d.terminal.state = 'failed';}]) {
    const changed = structuredClone(device); change(changed);
    assert.equal(setupDeviceChecks(changed, setup, 'US8010', now, enrollment, 'US').every(check => check.ready), false);
  }
});
test('unsupported regional readers and Canadian live mode cannot proceed', () => {
  assert.match(setupPaymentProblem(setup, 'FR', true), /Stripe M2/);
  assert.match(setupPaymentProblem({...setup, paymentTerminal: 'bbpos_wisepad3', stripeMode: 'live'}, 'CA', true), /Live payments/);
  assert.equal(setupPaymentProblem({...setup, stripeMode: 'live'}, 'US', true), '');
});
test('Nayax stays pending even when the screen is online', () => {
  const checks = setupDeviceChecks(screen(), {...setup, paymentTerminal: 'nayax'}, 'US8010', now, enrollment, 'US');
  assert.equal(checks.at(-1).ready, false); assert.match(checks.at(-1).detail, /integration is required/);
});
