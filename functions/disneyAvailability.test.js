/* eslint-env node */
const test = require("node:test");
const assert = require("node:assert/strict");
const {createDisneyAvailabilityHandler, publicStation, stationId} = require("./disneyAvailability");

const NOW = Date.parse("2026-12-16T00:40:00Z");
const kiosk = overrides => ({stationid: "FR1001", info: {client: "DISNEYPARIS", place: "Station 1 — City Hall"},
  count: 6, total: 11, timestamp: "2026-12-16T00:39:00Z", ...overrides});

async function request(rows, {method = "GET", query = {}, fail = false} = {}) {
  const calls = [];
  const db = {collection(name) {calls.push(["collection", name]); return this;},
    where(...args) {calls.push(["where", ...args]); return this;},
    select(...args) {calls.push(["select", ...args]); return this;},
    limit(value) {calls.push(["limit", value]); return this;},
    async get() {if (fail) throw new Error("internal credentials must not reach the response");
      return {docs: rows.map(value => ({data: () => value}))};}};
  const res = {headers: {}, set(key, value) {this.headers[key] = value; return this;},
    status(value) {this.code = value; return this;}, json(value) {this.body = value; return this;}, end() {return this;}};
  await createDisneyAvailabilityHandler({db, now: () => NOW})({method, query}, res);
  return {res, calls};
}

test("public availability exposes only the explicit guest fields", async () => {
  const {res, calls} = await request([kiosk({wifi: {password: "private"}, payment: {token: "private"},
    provisionid: "private", info: {client: "DISNEYPARIS", place: "City Hall", rep: "private"}})]);
  assert.equal(res.code, 200);
  assert.deepEqual(Object.keys(res.body.stations[0]).sort(),
      ["availableChargers", "occupiedChargers", "enabled", "lastUpdated", "location", "name", "online", "stationCode", "stationId", "status"].sort());
  assert.equal(JSON.stringify(res.body).includes("private"), false);
  assert.deepEqual(calls[1], ["where", "info.client", "==", "DISNEYPARIS"]);
  assert.equal(calls.find(call => call[0] === "select").includes("wifi"), false);
  assert.equal(res.headers["Cache-Control"], "no-store");
});

test("return inventory distinguishes occupied bays from charged inventory and rejects stale or invalid counts", () => {
  assert.equal(publicStation(kiosk(), NOW).occupiedChargers, 11);
  assert.equal(publicStation(kiosk({total: 0}), NOW).occupiedChargers, 0);
  assert.equal(publicStation(kiosk({total: "17"}), NOW).occupiedChargers, 17);
  assert.equal(publicStation(kiosk({timestamp: "2026-12-15T00:00:00Z"}), NOW).occupiedChargers, null);
  for (const total of [null, "", "  ", undefined, false, [], {}, -1, 1.5, 31]) {
    assert.equal(publicStation(kiosk({total}), NOW).occupiedChargers, null);
  }
});

test("foreign owners, test stations and unrelated station IDs are excluded", async () => {
  const {res} = await request([kiosk(), kiosk({stationid: "FR1002", info: {client: "OTHER"}}),
    kiosk({stationid: "FR0112"}), kiosk({stationid: "US8011"})]);
  assert.deepEqual(res.body.stations.map(station => station.stationId), ["FR1001"]);
});

test("stale, disabled and malformed inventory never advertise rentable chargers", () => {
  for (const overrides of [{timestamp: "2026-12-15T00:00:00Z"}, {timestamp: "not a date"},
    {active: false}, {enabled: false}, {disabled: true}, {status: "pending-provision"}]) {
    assert.equal(publicStation(kiosk(overrides), NOW).availableChargers, 0);
  }
  for (const count of [null, "", "  ", undefined, true, false, [], {}, -1, 1.5, "invalid", 301]) {
    const station = publicStation(kiosk({count}), NOW);
    assert.equal(station.availableChargers, null);
    assert.equal(station.status, "unknown");
  }
  assert.equal(publicStation(kiosk({count: 0}), NOW).status, "sold_out");
  assert.equal(publicStation(kiosk({timestamp: "2026-12-17T00:00:00Z"}), NOW).online, false);
});

test("station codes resolve to the same scoped station and unknown stations return 404", async () => {
  assert.equal(stationId("s01"), "FR1001");
  assert.equal(stationId("FR1030"), "FR1030");
  for (const value of ["S00", "S31", "US1001", "FR0112", "../kiosks", ["S01"]]) assert.equal(stationId(value), null);
  const {res} = await request([kiosk(), kiosk({stationid: "FR1002"})], {query: {station: "S01"}});
  assert.deepEqual(res.body.stations.map(station => station.stationId), ["FR1001"]);
  assert.equal((await request([kiosk()], {query: {station: "S02"}})).res.code, 404);
});

test("bad input and unsupported methods do not query Firestore", async () => {
  for (const options of [{method: "POST"}, {query: {station: "../secret"}}, {query: {client: "OTHER"}},
    {query: {station: ["S01", "S02"]}}, {method: "OPTIONS"}]) {
    const {res, calls} = await request([], options);
    assert.equal(calls.length, 0);
    assert.ok([204, 400, 405].includes(res.code));
  }
  const {res} = await request([kiosk()], {method: "HEAD"});
  assert.equal(res.code, 200);
  assert.equal(res.body, undefined);
});

test("database failures and ambiguous station identities fail without leaking internals", async () => {
  for (const options of [{rows: [], fail: true}, {rows: [kiosk(), kiosk()]},
    {rows: Array.from({length: 101}, () => kiosk())}]) {
    const {res} = await request(options.rows, options);
    assert.equal(res.code, 503);
    assert.equal(JSON.stringify(res.body).includes("credentials"), false);
  }
});
