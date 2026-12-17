/* eslint-env node */
const assert = require("node:assert/strict");
const test = require("node:test");

const {
  buildKioskAccessRecord,
  kioskAccessRecordsEqual,
  syncKioskAccessFromWrite,
} = require("./kioskAccessScope");

test("buildKioskAccessRecord normalizes the station and ownership identifiers", () => {
  assert.deepEqual(buildKioskAccessRecord("provision-1", {
    stationid: " us8004 ",
    info: {client: " client-one ", rep: " partner-one "},
  }), {
    stationId: "US8004",
    kioskDocId: "provision-1",
    clientId: "CLIENT-ONE",
    repId: "PARTNER-ONE", repIds: ["PARTNER-ONE"],
  });
});

test("buildKioskAccessRecord falls back to the kiosk document id", () => {
  assert.equal(buildKioskAccessRecord("ca8019", {})?.stationId, "CA8019");
  assert.equal(buildKioskAccessRecord("invalid/id", {}), null);
});

test("kioskAccessRecordsEqual detects ownership changes", () => {
  const first = buildKioskAccessRecord("one", {
    stationid: "US8004",
    info: {client: "CLIENT-ONE", rep: "PARTNER-ONE"},
  });
  assert.equal(kioskAccessRecordsEqual(first, {...first}), true);
  assert.equal(kioskAccessRecordsEqual(first, {...first, clientId: "CLIENT-TWO"}), false);
});

test("syncKioskAccessFromWrite skips ordinary kiosk heartbeat updates", async () => {
  let collectionCalls = 0;
  const kiosk = {stationid: "US8004", info: {client: "CLIENT-ONE"}};
  const result = await syncKioskAccessFromWrite({
    before: kiosk,
    after: {...kiosk, lastseen: "later"},
    kioskDocId: "provision-1",
    db: {collection() { collectionCalls += 1; }},
    serverTimestamp: () => "timestamp",
  });

  assert.deepEqual(result, {changed: false, stationId: "US8004"});
  assert.equal(collectionCalls, 0);
});

function projectionFixture(liveKiosk, projection) {
  const writes = [], deleted = [];
  const db = {collection: name => ({doc: id => ({name, id})}), runTransaction: callback => callback({
    get: async ref => ({exists: Boolean(ref.name === 'kiosks' ? liveKiosk : projection), data: () => ref.name === 'kiosks' ? liveKiosk : projection}),
    set: (ref, data) => writes.push({id: ref.id, data}), delete: ref => deleted.push(ref.id),
  })};
  return {db, writes, deleted};
}

test("syncKioskAccessFromWrite writes a new ownership projection", async () => {
  const kiosk = {stationid: 'US8004', info: {client: 'CLIENT-ONE', rep: 'PARTNER-ONE'}};
  const f = projectionFixture(kiosk);
  const result = await syncKioskAccessFromWrite({before: null, after: kiosk, kioskDocId: 'provision-1', db: f.db, serverTimestamp: () => 'timestamp'});
  assert.equal(result.changed, true);
  assert.deepEqual(f.writes, [{id: 'US8004', data: {stationId: 'US8004', kioskDocId: 'provision-1', clientId: 'CLIENT-ONE', repId: 'PARTNER-ONE', repIds: ['PARTNER-ONE'], updatedAt: 'timestamp'}}]);
});

test("syncKioskAccessFromWrite safely removes an old station projection", async () => {
  const f = projectionFixture(null, {kioskDocId: 'provision-1'});
  await syncKioskAccessFromWrite({before: {stationid: 'US8004', info: {client: 'CLIENT-ONE'}}, after: null, kioskDocId: 'provision-1', db: f.db, serverTimestamp: () => 'timestamp'});
  assert.deepEqual(f.deleted, ['US8004']);
});

test('a delayed projection trigger cannot restore the previous owner or partner after a transfer', async () => {
  const current = {stationid: 'US8012', info: {client: 'SECOND', rep: 'CURRENT-PARTNER'}, clientAssignment: {version: 2, assignedAt: '2026-10-22T01:00:00.000Z'}};
  const f = projectionFixture(current, buildKioskAccessRecord('provision-1', current));
  const previous = {stationid: 'US8012', info: {client: 'FIRST', rep: 'PREVIOUS-PARTNER'}};
  await syncKioskAccessFromWrite({before: null, after: previous, kioskDocId: 'provision-1', db: f.db, serverTimestamp: () => 'now'});
  await syncKioskAccessFromWrite({before: previous, after: null, kioskDocId: 'provision-1', db: f.db, serverTimestamp: () => 'now'});
  assert.deepEqual(f.writes, []); assert.deepEqual(f.deleted, []);
});
