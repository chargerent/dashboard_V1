'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { fetchDlpKiosks } = require('./disney-availability');

const station = overrides => ({stationId: 'FR1001', online: true, enabled: true,
  availableChargers: 6, occupiedChargers: 17, ...overrides});
const fetchRows = (stations, extra = {}) => fetchDlpKiosks({
  stationIds: ['FR1001', 'FR1002'],
  fetchImpl: async () => ({ok: true, json: async () => ({ok: true, stations})}),
  ...extra,
});

test('preserves charged inventory separately from occupied bays for return-slot calculations', async () => {
  const [kiosk] = await fetchRows([station({privateField: 'must not escape'})]);
  assert.deepEqual(kiosk, {stationid: 'FR1001', count: 6, total: 17});
  assert.equal(30 - kiosk.total, 13);
});

test('offline inventory is unavailable and disabled rentals retain fresh return inventory', async () => {
  assert.deepEqual(await fetchRows([station({online: false})]),
    [{stationid: 'FR1001', count: 0, total: null}]);
  assert.deepEqual(await fetchRows([station({enabled: false})]),
    [{stationid: 'FR1001', count: 0, total: 17}]);
});

test('unknown counts remain unknown and only valid physical inventory is accepted', async () => {
  for (const value of [null, undefined, '', '6', false, -1, 31, 1.5, {}]) {
    const [kiosk] = await fetchRows([station({availableChargers: value, occupiedChargers: value})]);
    assert.equal(kiosk.count, null);
    assert.equal(kiosk.total, null);
  }
  assert.deepEqual(await fetchRows([station({availableChargers: 0, occupiedChargers: 0})]),
    [{stationid: 'FR1001', count: 0, total: 0}]);
});

test('only configured Disney station IDs are returned and duplicates fail', async () => {
  assert.deepEqual(await fetchRows([station(), station({stationId: 'US8011'})]),
    [{stationid: 'FR1001', count: 6, total: 17}]);
  await assert.rejects(fetchRows([station(), station()]), /Duplicate/);
});

test('upstream failure and malformed responses fail instead of supplying invented availability', async () => {
  await assert.rejects(fetchRows([], {fetchImpl: async () => ({ok: false, status: 503})}), /HTTP 503/);
  for (const body of [{ok: false, stations: []}, {ok: true, stations: null},
    {ok: true, stations: Array.from({length: 31}, () => station())}]) {
    await assert.rejects(fetchRows([], {fetchImpl: async () => ({ok: true, json: async () => body})}), /Invalid/);
  }
  await assert.rejects(fetchRows([], {fetchImpl: async () => {throw new Error('network unavailable');}}), /network/);
});
