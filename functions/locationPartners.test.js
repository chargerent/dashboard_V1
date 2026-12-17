/* eslint-env node */
const test = require('node:test'), assert = require('node:assert/strict');
const {setup} = require('./usPartnerOnboardingTestSupport');
const {createLocationPartners} = require('./locationPartners');
const {syncKioskAccessFromWrite} = require('./kioskAccessScope');
const {partnerPercent, hasPartner, partnerRevenueShares, visiblePartnerPercent, applyPartnerAccess, allocateLocationRevenue} = require('./locationPartnerShares.mjs');
const ADMIN = {uid: 'admin', isAdmin: true};
function fixture() {
  const s = setup();
  const kiosk = stationid => ({stationid, info: {client: 'VENUE', country: 'US', location: 'ZOO', rep: 'ONE', reppercent: 20, accountpercent: 10}});
  s.records.set('kiosks/a', kiosk('US1000')); s.records.set('kiosks/b', kiosk('US1001'));
  s.records.set('kiosks/other', {...kiosk('US1002'), info: {...kiosk().info, location: 'OTHER'}});
  for (const id of ['ONE', 'TWO', 'THREE']) s.records.set('users/' + id, {clientId: id, role: 'partner', active: true, commission: 20});
  s.records.set('users/venue', {clientId: 'VENUE', role: 'client', commission: 10});
  const service = createLocationPartners({db: s.db, HttpsError: class extends Error {constructor(code, message) {super(message); this.code = code;}}, now: () => '2026-12-09T10:00:00Z'});
  const read = () => service.read({stationid: 'US1000'}, ADMIN);
  const save = async (shares, state) => {const current = state || await read(); return service.save({stationid: 'US1000', shares, revision: current.revision, membershipHash: current.membershipHash}, ADMIN);};
  return {...s, service, read, save, kiosk};
}
const SHARES = [{partnerId: 'ONE', percent: 20}, {partnerId: 'TWO', percent: 5}];
test('revenue shares use one revenue base and penny rounding never allocates more than was earned', () => {
  assert.deepEqual(allocateLocationRevenue(100, 10, SHARES), {clientShare: 10, partners: [{partnerId: 'ONE', percent: 20, share: 20}, {partnerId: 'TWO', percent: 5, share: 5}], companyShare: 65});
  const cent = allocateLocationRevenue(0.01, 0, [{partnerId: 'ONE', percent: 50}, {partnerId: 'TWO', percent: 50}]);
  assert.equal(cent.clientShare + cent.companyShare + cent.partners.reduce((sum, row) => sum + row.share, 0), 0.01);
});
test('two partners have independent location-wide rates, access and revenue shares', async () => {
  const s = fixture(); const result = await s.save(SHARES);
  assert.deepEqual(result.stationIds, ['US1000', 'US1001']); assert.deepEqual(result.shares, SHARES);
  for (const id of result.stationIds) {const access = s.records.get('kioskAccess/' + id); assert.deepEqual(access.repIds, ['ONE', 'TWO']); assert.deepEqual(access.partnerShares, SHARES);}
  assert.equal(s.records.has('kioskAccess/US1002'), false);
  const info = applyPartnerAccess(s.kiosk('US1000'), s.records.get('kioskAccess/US1000')).info;
  assert.deepEqual(partnerRevenueShares(info, 100), [{partnerId: 'ONE', percent: 20, share: 20}, {partnerId: 'TWO', percent: 5, share: 5}]);
  assert.equal(visiblePartnerPercent(info, {clientId: 'ONE'}), 20); assert.equal(visiblePartnerPercent(info, {clientId: 'TWO'}), 5); assert.equal(visiblePartnerPercent(info, {isAdmin: true}), 25);
  assert.equal(partnerPercent(info, 'TWO', 99), 5); assert.equal(hasPartner(info, 'unassigned'), false);
});
test('fractions and explicit zero survive saved reloads without profile fallback', async () => {
  const s = fixture(); await s.save([{partnerId: 'ONE', percent: 0}, {partnerId: 'TWO', percent: 2.75}]);
  const state = await s.read(); assert.equal(state.shares[0].percent, 0);
  assert.equal(partnerPercent({partnerShares: state.shares}, 'ONE', 20), 0);
  assert.equal(partnerRevenueShares({partnerShares: state.shares}, 200)[1].share, 5.5);
});
test('duplicate, blank, invalid, excessive and combined client percentages are rejected atomically', async () => {
  const s = fixture();
  for (const shares of [[{partnerId: 'ONE', percent: ''}], [{partnerId: 'ONE', percent: -1}], [{partnerId: 'ONE', percent: 1.234}], [{partnerId: 'ONE', percent: 91}], [{partnerId: 'ONE', percent: 20}, {partnerId: 'one', percent: 5}], [{partnerId: 'ONE', percent: 'Infinity'}]]) await assert.rejects(s.save(shares), {code: 'invalid-argument'});
  assert.equal([...s.records.keys()].some(key => key.startsWith('locationPartnerShares/')), false);
});
test('admin-only assignments require active partner accounts', async () => {
  const s = fixture(); await assert.rejects(s.service.read({stationid: 'US1000'}, {isAdmin: false}), {code: 'permission-denied'});
  await assert.rejects(s.service.save({stationid: 'US1000'}, {isAdmin: false}), {code: 'permission-denied'});
  await assert.rejects(s.save([{partnerId: 'UNKNOWN', percent: 5}]), {code: 'failed-precondition'});
  s.records.get('users/TWO').active = false;
  await assert.rejects(s.save(SHARES), {code: 'failed-precondition'});
});
test('stale and concurrent edits or changed kiosk membership cannot partially overwrite a location', async () => {
  const s = fixture(), state = await s.read();
  const results = await Promise.allSettled([s.save(SHARES, state), s.save([{partnerId: 'THREE', percent: 10}], state)]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1); assert.equal(results.find(r => r.status === 'rejected').reason.code, 'aborted');
  const current = await s.read(); s.records.set('kiosks/new', s.kiosk('US1003'));
  await assert.rejects(s.save([], current), {code: 'aborted'}); assert.deepEqual((await s.read()).shares, SHARES);
});
test('heartbeat replacement preserves shares and a new kiosk inherits the location allocation', async () => {
  const s = fixture(); await s.save(SHARES);
  const before = s.kiosk('US1000'), after = {...before, info: {...before.info, rep: 'OLD-FIRMWARE-VALUE'}}; s.records.set('kiosks/a', after);
  await syncKioskAccessFromWrite({before, after, kioskDocId: 'a', db: s.db, serverTimestamp: () => 'now'});
  assert.deepEqual(s.records.get('kioskAccess/US1000').repIds, ['ONE', 'TWO']);
  const fresh = s.kiosk('US1003'); s.records.set('kiosks/new', fresh);
  await syncKioskAccessFromWrite({before: null, after: fresh, kioskDocId: 'new', db: s.db, serverTimestamp: () => 'now'});
  assert.deepEqual(s.records.get('kioskAccess/US1003').partnerShares, SHARES);
});
test('removal revokes the former partner immediately and survives stale firmware updates', async () => {
  const s = fixture(); await s.save(SHARES); await s.save([{partnerId: 'TWO', percent: 5}]);
  assert.deepEqual(s.records.get('kioskAccess/US1000').repIds, ['TWO']);
  const after = s.kiosk('US1000'); s.records.set('kiosks/a', after);
  await syncKioskAccessFromWrite({before: {...after, info: {}}, after, kioskDocId: 'a', db: s.db, serverTimestamp: () => 'now'});
  assert.deepEqual(s.records.get('kioskAccess/US1000').repIds, ['TWO']);
  await s.save([]); assert.deepEqual(s.records.get('kioskAccess/US1000').repIds, []);
});
test('moving a kiosk to another location updates access even when legacy partner and client stay the same', async () => {
  const s = fixture(); await s.save(SHARES);
  const before = s.kiosk('US1000'), after = {...before, info: {...before.info, location: 'OTHER'}}; s.records.set('kiosks/a', after);
  await syncKioskAccessFromWrite({before, after, kioskDocId: 'a', db: s.db, serverTimestamp: () => 'now'});
  assert.deepEqual(s.records.get('kioskAccess/US1000').repIds, ['ONE']);
});
