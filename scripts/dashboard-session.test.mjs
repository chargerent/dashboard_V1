import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DASHBOARD_SESSION_TIMEOUT_MS,
  getDashboardSession,
  resumeDashboardSession,
  updateDashboardActivity,
} from '../src/utils/dashboardSession.js';

function memoryStorage() {
  const values = new Map();
  return {getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value)};
}

const start = 2_000_000_000_000;

test('refreshes retain the last real activity and expire exactly at fifteen minutes', () => {
  const storage = memoryStorage();
  resumeDashboardSession('arthur', start, start, storage);
  const active = updateDashboardActivity('arthur', start + 60_000, storage);
  assert.equal(active.lastActivityAt, start + 60_000);
  const resumed = resumeDashboardSession('arthur', start, start + 600_000, storage);
  assert.equal(resumed.lastActivityAt, active.lastActivityAt);
  const expiry = active.lastActivityAt + DASHBOARD_SESSION_TIMEOUT_MS;
  assert.ok(resumeDashboardSession('arthur', start, expiry - 1, storage));
  assert.equal(resumeDashboardSession('arthur', start, expiry, storage), null);
  assert.equal(updateDashboardActivity('arthur', expiry + 1, storage), null);
  assert.equal(getDashboardSession('arthur', storage).lastActivityAt, active.lastActivityAt);
});

test('a fresh authentication starts a new window after the earlier session expired', () => {
  const storage = memoryStorage();
  resumeDashboardSession('arthur', start, start, storage);
  const fresh = start + DASHBOARD_SESSION_TIMEOUT_MS + 10_000;
  assert.equal(resumeDashboardSession('arthur', start, fresh, storage), null);
  assert.equal(resumeDashboardSession('arthur', fresh, fresh, storage).lastActivityAt, fresh);
  assert.equal(resumeDashboardSession('arthur', start, fresh + 1000, storage).authTime, fresh);
});

test('legacy sessions use authentication time and never gain a new window from a refresh', () => {
  const storage = memoryStorage();
  assert.equal(resumeDashboardSession('legacy', start, start + DASHBOARD_SESSION_TIMEOUT_MS, storage), null);
  assert.equal(resumeDashboardSession('recent', start, start + 60_000, storage).lastActivityAt, start);
});

test('shared activity extends the browser session and stays isolated by account', () => {
  const storage = memoryStorage();
  resumeDashboardSession('arthur', start, start, storage);
  resumeDashboardSession('disney', start, start, storage);
  updateDashboardActivity('arthur', start + 120_000, storage);
  assert.equal(resumeDashboardSession('arthur', start, start + 240_000, storage).lastActivityAt, start + 120_000);
  assert.equal(getDashboardSession('disney', storage).lastActivityAt, start);
});

test('invalid persistence and future activity cannot restore an old session', () => {
  const storage = memoryStorage();
  storage.setItem('dashboardActivity:arthur', '{broken');
  assert.equal(resumeDashboardSession('arthur', start, start + DASHBOARD_SESSION_TIMEOUT_MS, storage), null);
  storage.setItem('dashboardActivity:arthur', JSON.stringify({userId: 'arthur', authTime: start, lastActivityAt: start + 5000}));
  assert.equal(resumeDashboardSession('arthur', start, start, storage), null);
  const unavailable = {getItem: () => {throw new Error('unavailable');}, setItem: () => {throw new Error('unavailable');}};
  assert.equal(resumeDashboardSession('arthur', start, start, unavailable), null);
});
