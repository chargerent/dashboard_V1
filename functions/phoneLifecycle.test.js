/* eslint-env node */
const assert = require("node:assert/strict");
const test = require("node:test");
const {unassignPhone, deletePhone} = require("./phoneLifecycle");
const {authenticateDeviceRequest, recordCommandResult, recordScreenUpdate} = require("./phoneControl");
const crypto = require("node:crypto");
const deviceId = "abcdef1234567890";
const path = `phoneDevices/${deviceId}`;
const auth = {isAdmin: true, uid: "admin-1"};
const input = {deviceId, expectedStationId: "CA0007", confirmed: true};
const DELETE = Symbol("delete");

function fixture(extra = {}) {
  const documents = new Map(Object.entries({
    [path]: {deviceId, stationId: "CA0007", enrollmentState: "enrolled", inventory: {model: "Pixel 6a"}},
    "phoneKioskAssignments/CA0007": {deviceId, stationId: "CA0007"},
    "phoneDeviceEnrollments/old-code": {deviceId, stationId: "CA0007"},
    "kiosks/physical-kiosk": {stationid: "CA0007"},
    "phoneDevices/other-phone": {stationId: "US0001"},
    "phoneKioskAssignments/US0001": {deviceId: "other-phone", stationId: "US0001"},
    ...extra,
  }));
  const snapshot = (ref) => ({ref, id: ref.id, exists: documents.has(ref.path),
    data: () => structuredClone(documents.get(ref.path))});
  const collection = (name) => ({
    doc: (id) => {const ref = {id, path: `${name}/${id}`}; ref.get = async () => snapshot(ref); return ref;},
    where: (key, operator, value) => ({get: async () => {
      assert.equal(operator, "==");
      return {docs: [...documents.keys()].filter((p) => p.startsWith(`${name}/`) &&
        documents.get(p)[key] === value).map((p) => snapshot(collection(name).doc(p.split("/")[1])))};
    }}),
  });
  let beforeTransaction;
  const db = {collection, runTransaction: async (fn) => {
    beforeTransaction?.();
    const writes = [];
    const result = await fn({get: (ref) => ref.get(), delete: (ref) => writes.push(() => documents.delete(ref.path)),
      update: (ref, value) => writes.push(() => {
        assert.ok(documents.has(ref.path));
        const updated = {...documents.get(ref.path), ...value};
        for (const [key, item] of Object.entries(updated)) if (item === DELETE) delete updated[key];
        documents.set(ref.path, updated);
      }), set: () => {throw Error("Unexpected write after phone removal");}});
    for (const write of writes) write();
    return result;
  }};
  return {documents, db, admin: {firestore: {FieldValue: {delete: () => DELETE, serverTimestamp: () => 1234}}},
    beforeTransaction: (callback) => {beforeTransaction = callback;}};
}

test("unassign retains enrollment, market and inventory, removes its binding and old grant", async () => {
  const f = fixture();
  const result = await unassignPhone(input, auth, f);
  assert.equal(result.deleted, false);
  assert.equal(f.documents.get(path).stationId, null);
  assert.equal(f.documents.get(path).assignmentState, "unassigned");
  assert.equal(f.documents.get(path).market, "CA");
  assert.equal(f.documents.get(path).enrollmentState, "enrolled");
  assert.equal(f.documents.get(path).inventory.model, "Pixel 6a");
  assert.equal(f.documents.has("phoneKioskAssignments/CA0007"), false);
  assert.equal(f.documents.has("phoneDeviceEnrollments/old-code"), false);
  assert.ok(f.documents.has("kiosks/physical-kiosk"));
  assert.ok(f.documents.has("phoneKioskAssignments/US0001"));
});

test("delete removes assigned and unassigned phones without deleting the kiosk or command history", async () => {
  for (const unassigned of [false, true]) {
    const f = fixture({"phoneDeviceCommands/history": {deviceId, status: "completed"}});
    if (unassigned) await unassignPhone(input, auth, f);
    const result = await deletePhone({...input, expectedStationId: unassigned ? "" : "CA0007"}, auth, f);
    assert.equal(result.deleted, true);
    assert.equal(f.documents.has(path), false);
    assert.equal(f.documents.has("phoneKioskAssignments/CA0007"), false);
    assert.equal(f.documents.has("phoneDeviceEnrollments/old-code"), false);
    assert.ok(f.documents.has("kiosks/physical-kiosk"));
    assert.ok(f.documents.has("phoneDeviceCommands/history"));
  }
});

test("rejects unauthorized, unconfirmed, stale and malformed requests without writing", async () => {
  for (const operation of [unassignPhone, deletePhone]) {
    for (const [data, actor, code] of [
      [input, {isAdmin: false, profile: {features: {phone_control: true}}}, "permission-denied"],
      [{...input, confirmed: false}, auth, "failed-precondition"],
      [{...input, expectedStationId: "US0001"}, auth, "aborted"],
      [{...input, expectedStationId: undefined}, auth, "invalid-argument"],
    ]) {
      const f = fixture(); const before = structuredClone(f.documents);
      await assert.rejects(operation(data, actor, f), {code});
      assert.deepEqual(f.documents, before);
    }
  }
});

test("blocks active payment, checkout, assignment, command, screen and integrated kiosk removal", async () => {
  const cases = [
    {terminal: {enabled: true}}, {inventory: {stripeTerminal: {configured: true}}},
    {inventory: {m2Terminal: {configured: true}}}, {inventory: {terminalLockdownActive: true}},
    {inventory: {terminalLockdownDesired: true}}, {terminal: {lockdownEnabled: true}},
    {inventory: {media: {checkoutBusy: true}}}, {pendingAssignment: {toStationId: "CA0008"}},
    {assignmentTransitionOutcome: {commandId: "pending"}}, {deviceKind: "integrated_kiosk"},
    {screen: {live: {active: true, expiresAt: Date.now() + 60000}}},
    {screen: {webrtc: {state: "connected", expiresAt: Date.now() + 60000}}},
  ];
  for (const operation of [unassignPhone, deletePhone]) {
    for (const patch of cases) {
      const f = fixture(); Object.assign(f.documents.get(path), patch);
      const before = structuredClone(f.documents);
      await assert.rejects(operation(input, auth, f), {code: "failed-precondition"});
      assert.deepEqual(f.documents, before);
    }
    for (const extra of [
      {"kioskInstallations/active": {deviceId, active: true}},
      {"phoneDeviceCommands/current": {deviceId, status: "running", expiresAt: Date.now() + 60000}},
      {"phoneKioskAssignments/CA0008": {pendingDeviceId: deviceId}},
      {"phoneKioskAssignments/CA0008": {deviceId}},
      {"phoneKioskAssignments/CA0007": {deviceId: "replacement"}},
    ]) {
      const f = fixture(extra); const before = structuredClone(f.documents);
      await assert.rejects(operation(input, auth, f), {code: "failed-precondition"});
      assert.deepEqual(f.documents, before);
    }
  }
});

test("deleted phones cannot authenticate or be recreated by in-flight screen or command reports", async () => {
  const identity = crypto.generateKeyPairSync("ec", {namedCurve: "prime256v1"});
  for (const operation of [recordCommandResult, recordScreenUpdate]) {
    const f = fixture();
    f.documents.get(path).publicKey = identity.publicKey.export({type: "spki", format: "der"}).toString("base64");
    const data = operation === recordCommandResult ? {commandId: "phone-command-test-1234", status: "completed"} : {screen: {}};
    const rawBody = Buffer.from(JSON.stringify(data));
    const timestamp = Date.now(); const nonce = "test-nonce-1234567890";
    const signature = crypto.sign("sha256", Buffer.concat([Buffer.from(`${timestamp}\n${nonce}\n`), rawBody]), identity.privateKey).toString("base64");
    const headers = {"X-Phone-Device": deviceId, "X-Phone-Timestamp": String(timestamp), "X-Phone-Nonce": nonce, "X-Phone-Signature": signature};
    const req = {rawBody, get: (key) => headers[key]};
    await authenticateDeviceRequest(req, f);
    f.beforeTransaction(() => f.documents.delete(path));
    await assert.rejects(operation(data, req, f), {code: "unauthenticated"});
    assert.equal(f.documents.has(path), false);
    await assert.rejects(authenticateDeviceRequest(req, f), {code: "unauthenticated"});
  }
});
