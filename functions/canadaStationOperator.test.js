'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createCanadaStationOperator} = require('./canadaStationOperator.cjs');

class HttpsError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const admin = {uid: 'admin-user', isAdmin: true};
const command = {stationid: 'CA8003', requestId: 'test-0001'};

function fixture() {
  const rows = new Map([
    ['kiosks/id-virtual', {stationid: command.stationid, regionalBackend: 'canada',
      active: true, enabled: true, mobileCheckout: {controlOwner: 'canada_checkout_v1', enabled: true},
      info: {country: 'CA', client: 'SDI'}, hardware: {type: 'CK48'}}],
    ['phoneKioskAssignments/CA8003', {stationId: command.stationid, deviceId: 'mock-screen'}],
  ]);
  const read = path => ({id: path.split('/').at(-1), ref: {path}, data: () => rows.get(path)});
  const db = {
    collection: name => ({
      doc: id => ({path: `${name}/${id}`, get: async () => read(`${name}/${id}`)}),
      where: (field, _, value) => ({limit: () => ({get: async () => {
        const docs = [...rows.keys()].filter(path => path.startsWith(`${name}/`) && rows.get(path)[field] === value).map(read);
        return {docs, size: docs.length};
      }})}),
    }),
    runTransaction: fn => fn({
      get: async ref => read(ref.path),
      update: (ref, change) => rows.set(ref.path, {...rows.get(ref.path), ...change}),
      create: (ref, data) => rows.set(ref.path, data),
    }),
  };
  const forwarded = [], device = [];
  const run = createCanadaStationOperator({
    db, HttpsError,
    sendCommand: async (...args) => {
      device.push(args);
      return {commandId: command.requestId, status: 'queued'};
    },
    request: async options => {
      forwarded.push(options);
      return {status: 200, data: {result: {id: command.requestId, state: 'queued',
        stationId: command.stationid, action: 'eject count'}}};
    },
  });
  return {run, rows, forwarded, device};
}

test('the dashboard forwards batch commands only for the current Canadian controller and scoped operator', async () => {
  const f = fixture();
  const operator = {uid: 'operator-1', profile: {clientId: 'SDI', commands: {eject_multiple: true}}};
  const input = {...command, action: 'eject count', slotid: 10};
  assert.equal((await f.run(input, operator)).state, 'queued');
  assert.deepEqual(f.forwarded[0].data.data, input);
  assert.equal(f.forwarded[0].data.auth.profile.commands.eject_multiple, true);
  await f.run({...input, status: true}, operator);
  assert.deepEqual(f.forwarded[1].data.data, {...command, action: 'status'});
  await assert.rejects(f.run(input, {...operator, profile: {...operator.profile, clientId: 'OTHER'}}),
    {code: 'permission-denied'});
  f.rows.get('kiosks/id-virtual').mobileCheckout.controlOwner = 'existing-backend';
  await assert.rejects(f.run(input, admin), {code: 'failed-precondition'});
  assert.equal(f.forwarded.length, 2);
});

test('reload, screen capture and audio go to the assigned signed Android service', async () => {
  const f = fixture();
  for (const [action, operation] of [['reload ui', 'MEDIA_RELOAD'],
    ['screenshot', 'MEDIA_CAPTURE_KIOSK'], ['set volume', 'MEDIA_SET_VOLUME']]) {
    assert.equal((await f.run({...command, action, volume: 25}, admin)).state, 'queued');
    const [payload,, stationId, provisionId] = f.device.at(-1);
    assert.equal(payload.operation, operation);
    assert.equal(payload.deviceId, 'mock-screen');
    assert.equal(stationId, command.stationid);
    assert.equal(provisionId, 'id-virtual');
  }
  assert.equal(f.forwarded.length, 0);
  f.rows.set('phoneDeviceCommands/test-0001', {stationId: command.stationid, deviceId: 'mock-screen',
    createdBy: admin.uid, operation: 'MEDIA_CAPTURE_KIOSK', status: 'completed', result: {dataUrl: 'mock-image'}});
  assert.equal((await f.run({...command, action: 'screenshot', status: true}, admin)).result.dataUrl, 'mock-image');
  f.rows.get('phoneKioskAssignments/CA8003').pendingDeviceId = 'new-screen';
  await assert.rejects(f.run({...command, action: 'reload ui'}, admin), {code: 'failed-precondition'});
});

test('rental enable and disable change availability and keep returns-only stations protected', async () => {
  const f = fixture();
  assert.deepEqual((await f.run({...command, action: 'disable'}, admin)).kiosk, {enabled: false, disabled: true});
  const kiosk = f.rows.get('kiosks/id-virtual');
  kiosk.mobileCheckout.enabled = false;
  await assert.rejects(f.run({...command, requestId: 'test-0002', action: 'enable'}, admin),
    {code: 'failed-precondition'});
  assert.equal(kiosk.active, true);
  assert.equal(kiosk.enabled, false);
});
