import assert from 'node:assert/strict';
import test from 'node:test';
import {canChangeModuleWifi, changeModuleWifi, modulesReadyForWifi, wifiTelemetryProgress} from '../src/utils/moduleWifiChange.js';

const now = Date.now();
const station = count => ({stationid: 'US8018', provisionid: 'fixture-provision', info: {client: 'PORTSAID'}, hardware: {type: 'CT3'},
  clientAssignment: {version: 1}, modules: Array.from({length: count}, (_, i) => ({id: String(i + 1), online: true, lastupdate: now - 1000})),
  observedWifiByModule: Object.fromEntries(Array.from({length: count}, (_, i) => [String(i + 1), {ssid: 'Old network', reportedAt: now - 1000}]))});
function telemetry(kiosk, ids = kiosk.modules.map(m => m.id)) {
  const next = structuredClone(kiosk);
  for (const id of ids) {next.modules.find(m => m.id === id).lastupdate = now + 100; next.observedWifiByModule[id] = {ssid: 'New network', reportedAt: now + 100};}
  return next;
}
class Socket extends EventTarget {
  readyState = 1;
  closed = false;
  send(value) {this.command = JSON.parse(value); this.onSend?.(this.command.data);}
  reply(data) {this.dispatchEvent(new MessageEvent('message', {data: JSON.stringify(data)}));}
  close() {this.closed = true;}
}
function setup({count = 1, timeoutMs = 80} = {}) {
  const kiosk = station(count), socket = new Socket(), progress = [];
  let current = structuredClone(kiosk), reads = 0;
  const run = overrides => changeModuleWifi({kiosk, ssid: 'New network', password: 'fixture-secret', now: () => now,
    getToken: async () => 'fixture-token', readStation: async () => ++reads === 1 ? kiosk : current,
    openSocket: () => socket, pollMs: 2, timeoutMs, onProgress: p => progress.push(p), ...overrides});
  const reply = (status, extra = {}) => queueMicrotask(() => socket.reply({action: 'wifichange', stationid: kiosk.stationid, requestId: socket.command.data.requestId, status, ...extra}));
  return {kiosk, socket, progress, run, reply, update: value => {current = value;}};
}

test('a command acknowledgement and saved SSID do not confirm a switch', async () => {
  const h = setup(); h.socket.onSend = () => h.reply(1); h.update({...h.kiosk, wifi: {name: 'New network'}});
  await assert.rejects(h.run(), /not confirmed/);
  assert(h.socket.closed);
});
test('fresh SSID telemetry plus heartbeat and the matching command result confirm success', async () => {
  const h = setup(); h.update(telemetry(h.kiosk)); h.socket.onSend = () => h.reply(1);
  const result = await h.run();
  assert.equal(result.complete, true); assert.equal(result.confirmedModuleCount, 1);
  assert.equal(h.socket.command.data.action, 'wifichange'); assert.equal(h.socket.command.data.provisionid, 'fixture-provision');
  assert(!JSON.stringify([h.progress, result]).includes('fixture-secret'));
});
test('every controller must report the new network', async () => {
  const h = setup({count: 2}); h.socket.onSend = () => h.reply(1); h.update(telemetry(h.kiosk, ['1']));
  const request = h.run();
  await new Promise(r => setTimeout(r, 12));
  assert(h.progress.some(p => p.confirmedModuleCount === 1 && p.complete === false));
  h.update(telemetry(h.kiosk)); assert.equal((await request).confirmedModuleCount, 2);
});
test('old reports, heartbeat alone, and telemetry for another request never produce success', async () => {
  const h = setup(); h.update(telemetry(h.kiosk));
  h.socket.onSend = () => h.reply(1, {requestId: 'other-request'});
  await assert.rejects(h.run(), /not confirmed/);
  const old = telemetry(h.kiosk); old.observedWifiByModule['1'].reportedAt = now - 1;
  assert.equal(wifiTelemetryProgress(old, h.kiosk, 'New network', now).complete, false);
});
test('rejection is shown immediately and stops polling', async () => {
  const h = setup(); h.socket.onSend = () => h.reply(0, {status_en: 'Wi-Fi credentials rejected'});
  await assert.rejects(h.run(), /credentials rejected/); assert(h.socket.closed);
});
test('stale modules and changed ownership stop the command before sending', async () => {
  const h = setup();
  await assert.rejects(h.run({readStation: async () => ({...h.kiosk, modules: [{id: '1', lastupdate: now - 180000}]})}), /must be online/);
  assert.equal(h.socket.command, undefined);
  await assert.rejects(h.run({readStation: async () => ({...h.kiosk, info: {client: 'DIFFERENT'}})}), /assignment or modules changed/);
  assert.equal(h.socket.command, undefined);
});
test('ownership changing while waiting prevents confirmation', async () => {
  const h = setup(); h.update({...telemetry(h.kiosk), clientAssignment: {version: 2}}); h.socket.onSend = () => h.reply(1);
  await assert.rejects(h.run(), /assignment or modules changed/);
});
test('abort and transport failures do not claim success', async () => {
  const h = setup(), controller = new AbortController(); h.socket.onSend = () => queueMicrotask(() => controller.abort());
  await assert.rejects(h.run({signal: controller.signal}), /confirmation stopped/);
  const j = setup(); j.socket.onSend = () => queueMicrotask(() => j.socket.dispatchEvent(new Event('close')));
  await assert.rejects(j.run(), /closed before confirmation/);
});
test('permissions and online checks match the module command capability', () => {
  const k = station(1);
  assert(canChangeModuleWifi(k, {role: 'admin'}));
  assert(!canChangeModuleWifi(k, {commands: {edit: true}}));
  assert(!canChangeModuleWifi({...k, hardware: {type: 'CTF7'}}, {role: 'admin'}));
  assert(!canChangeModuleWifi({...k, hardware: {type: 'CT3', checkoutExecution: 'local'}}, {role: 'admin'}));
  assert(!modulesReadyForWifi({...k, modules: [{id: '1', online: true, lastupdate: now - 180000}]}, now));
});
test('only the selected module needs fresh telemetry in module scope', async () => {
  const h = setup({count: 2}); h.update(telemetry(h.kiosk, ['2']));
  h.socket.onSend = command => {
    if (command.action === 'wificapabilities') queueMicrotask(() => h.socket.reply({action: 'wificapabilities', stationid: h.kiosk.stationid, requestId: command.requestId, wifiScopeVersion: 1, moduleScope: true}));
    else h.reply(1, {moduleids: command.moduleids});
  };
  const result = await h.run({moduleId: '2', allModules: false});
  assert.equal(h.socket.command.data.action, 'modulewifichange');
  assert.deepEqual(h.socket.command.data.moduleids, ['2']);
  assert.equal(result.confirmedModuleCount, 1);
});
test('an older service receives only a capability probe, never scoped credentials', async () => {
  const h = setup({count: 2});
  await assert.rejects(h.run({moduleId: '2', allModules: false, scopeTimeoutMs: 8}), /No Wi-Fi settings were sent/);
  assert.equal(h.socket.command.data.action, 'wificapabilities');
  assert(!JSON.stringify(h.socket.command).includes('fixture-secret'));
});
test('a scoped command response must name exactly the chosen module', async () => {
  const h = setup({count: 2}); h.update(telemetry(h.kiosk, ['2']));
  h.socket.onSend = command => {
    if (command.action === 'wificapabilities') queueMicrotask(() => h.socket.reply({action: 'wificapabilities', stationid: h.kiosk.stationid, requestId: command.requestId, wifiScopeVersion: 1, moduleScope: true}));
    else h.reply(1, {moduleids: ['1', '2']});
  };
  await assert.rejects(h.run({moduleId: '2', allModules: false}), /did not confirm the selected module/);
});
