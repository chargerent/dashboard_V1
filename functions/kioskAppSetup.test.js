const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {normalizeAppSetup, assertAppSetupMatchesKiosk} = require('./kioskAppSetup');
const {createEnrollment, enrollDevice, assignDevice} = require('./phoneControl');
const setup = {connectionMode: 'direct', hardwareVendor: 'besiter', paymentTerminal: 'stripe_m2', stripeMode: 'test'};
const kiosk = {stationid: 'US8010', hardware: {vendor: 'besiter', checkoutExecution: 'local'}, info: {country: 'US'}};

function fixture(station = kiosk) {
  const documents = new Map([['kiosks/provision-test', structuredClone(station)]]);
  const snapshot = ref => ({id: ref.id, exists: documents.has(ref.path), data: () => documents.get(ref.path)});
  const db = {
    collection(name) {
      return {
        doc(id) {const ref = {id, path: `${name}/${id}`}; ref.get = async () => snapshot(ref); ref.set = async data => {documents.set(ref.path, data);}; return ref;},
        where(field, _operator, value) {return {limit() {return {get: async () => {
          const docs = [...documents.entries()].filter(([path, data]) => path.startsWith(`${name}/`) && data[field] === value).map(([path]) => snapshot({id: path.split('/')[1], path}));
          return {empty: docs.length === 0, docs};
        }};}};},
      };
    },
    async runTransaction(fn) {
      const writes = [];
      const result = await fn({get: async ref => snapshot(ref), set: (ref, data, options = {}) => writes.push(() => documents.set(ref.path, {...(options.merge ? documents.get(ref.path) : {}), ...data}))});
      writes.forEach(write => write()); return result;
    },
  };
  const keys = crypto.generateKeyPairSync('ec', {namedCurve: 'prime256v1'});
  return {documents, dependencies: {db, admin: {firestore: {FieldValue: {serverTimestamp: () => new Date()}}}, privateKeyPem: keys.privateKey.export({format: 'pem', type: 'pkcs8'})},
    publicKey: keys.publicKey.export({format: 'der', type: 'spki'}).toString('base64')};
}

test('guided choices validate connection, manufacturer, reader and mode while legacy enrollment stays optional', () => {
  assert.equal(normalizeAppSetup(undefined), null);
  assert.deepEqual(normalizeAppSetup({...setup, ignored: 'secret'}), setup);
  for (const patch of [{connectionMode: 'guess'}, {hardwareVendor: ''}, {paymentTerminal: 'other'}, {stripeMode: 'unknown'}]) assert.throws(() => normalizeAppSetup({...setup, ...patch}), /Choose the module/);
  assert.throws(() => normalizeAppSetup({...setup, hardwareVendor: 'lita', connectionMode: 'remote'}), /Lita currently requires/);
});

test('setup matches the saved hardware and regional Stripe policy', () => {
  assertAppSetupMatchesKiosk(setup, kiosk, 'US8010');
  assert.throws(() => assertAppSetupMatchesKiosk({...setup, connectionMode: 'remote'}, kiosk, 'US8010'), /different machine/);
  assert.throws(() => assertAppSetupMatchesKiosk({...setup, hardwareVendor: 'lita'}, kiosk, 'US8010'), /different machine/);
  assert.throws(() => assertAppSetupMatchesKiosk({...setup, paymentTerminal: 'bbpos_wisepad3'}, kiosk, 'US8010'), /address country/);
  const ca = {...kiosk, info: {country: 'CA'}};
  assert.throws(() => assertAppSetupMatchesKiosk({...setup, paymentTerminal: 'bbpos_wisepad3', stripeMode: 'live'}, ca, 'CA8010'), /Live payments/);
});

test('code binds its exact setup and enrollment identity to the newly enrolled screen', async () => {
  const f = fixture();
  const created = await createEnrollment({stationId: 'US8010', market: 'US', deviceKind: 'integrated_kiosk', setup}, {uid: 'admin'}, f.dependencies);
  assert.equal(created.enrollmentId.length, 64);
  const saved = f.documents.get(`phoneDeviceEnrollments/${created.enrollmentId}`);
  assert.deepEqual(saved.setup, setup); assert.equal(saved.setupProvisionId, 'provision-test');
  const result = await enrollDevice({enrollmentCode: created.enrollmentCode, publicKey: f.publicKey, inventory: {deviceKind: 'media_kiosk', packageName: 'com.chargerent.media.lab'}}, f.dependencies);
  const device = f.documents.get(`phoneDevices/${result.deviceId}`);
  assert.equal(device.enrollmentId, created.enrollmentId); assert.deepEqual(device.setup, setup);
  assert.equal(f.documents.get(`phoneKioskAssignments/US8010`).deviceId, result.deviceId);
});

test('changed station hardware invalidates the enrollment without consuming the code', async () => {
  const f = fixture();
  const created = await createEnrollment({stationId: 'US8010', market: 'US', deviceKind: 'integrated_kiosk', setup}, {uid: 'admin'}, f.dependencies);
  f.documents.get('kiosks/provision-test').hardware.checkoutExecution = 'backend';
  await assert.rejects(() => enrollDevice({enrollmentCode: created.enrollmentCode, publicKey: f.publicKey, inventory: {deviceKind: 'media_kiosk', packageName: 'com.chargerent.media.lab'}}, f.dependencies), /different machine/);
  assert.equal(f.documents.get(`phoneDeviceEnrollments/${created.enrollmentId}`).state, 'pending');
  assert.equal([...f.documents.keys()].filter(path => path.startsWith('phoneDevices/')).length, 0);
});

test('new codes cannot replace an occupied screen or mix station markets', async () => {
  const f = fixture();
  await assert.rejects(() => createEnrollment({stationId: 'US8010', market: 'FR', deviceKind: 'integrated_kiosk', setup}, {uid: 'admin'}, f.dependencies), /selected market/);
  f.documents.set('phoneKioskAssignments/US8010', {deviceId: 'existing-screen'});
  await assert.rejects(() => createEnrollment({stationId: 'US8010', market: 'US', deviceKind: 'integrated_kiosk', setup}, {uid: 'admin'}, f.dependencies), /already has a managed Android/);
});

test('Nayax intent can be saved but no terminal activation is invented', async () => {
  const f = fixture();
  const nayax = {...setup, paymentTerminal: 'nayax'};
  const created = await createEnrollment({market: 'US', deviceKind: 'integrated_kiosk', setup: nayax}, {uid: 'admin'}, f.dependencies);
  assert.equal(f.documents.get(`phoneDeviceEnrollments/${created.enrollmentId}`).setup.paymentTerminal, 'nayax');
  await assert.rejects(() => assignDevice({deviceId: 'screen-123456789', stationId: 'US8010', terminalEnabled: false, setup: nayax}, {uid: 'admin'}, f.dependencies), /Nayax provisioning is not integrated/);
});
