/* eslint-env node */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadWorker(appNames) {
  const calls = {initialized: 0, queued: 0, reconciled: 0};
  const admin = {
    apps: appNames.map(name => ({name})),
    initializeApp() {
      calls.initialized++;
      const app = {name: '[DEFAULT]'};
      this.apps.push(app);
      return app;
    },
    firestore() {
      if (!this.apps.some(app => app.name === '[DEFAULT]')) {
        throw Error('The default Firebase app does not exist.');
      }
      return {};
    },
  };
  const settlement = {
    createYyzSettlement: () => ({
      enqueue: async () => { calls.queued++; },
      reconcile: async () => { calls.reconciled++; },
    }),
    inScope: after => after?.scope === 'YYZ',
    shouldEnqueue: () => true,
    validSignature: () => false,
  };
  const definitions = {
    'firebase-functions/v2/firestore': {onDocumentWritten: (_options, handler) => handler},
    'firebase-functions/v2/scheduler': {onSchedule: (_options, handler) => handler},
    'firebase-functions/v2/https': {onRequest: (_options, handler) => handler},
    'firebase-functions/params': {defineSecret: () => ({value: () => 'unused-in-test'})},
    'firebase-admin': admin,
    stripe: class Stripe {},
    './yyzStripeSettlement': settlement,
  };
  const exports = {};
  const source = fs.readFileSync(path.join(__dirname, 'yyzStripeFunctions.js'), 'utf8');
  vm.runInNewContext(source, {exports, require: name => {
    assert.ok(Object.hasOwn(definitions, name), `unexpected import: ${name}`);
    return definitions[name];
  }});
  return {worker: exports.yyzStripe_returnChanged, calls, admin};
}

const event = {
  data: {after: {data: () => ({scope: 'YYZ'})}, before: {data: () => undefined}},
  params: {rentalId: 'pi_TEST'},
};

test('named Firebase app does not prevent default app initialization', async () => {
  const {worker, calls, admin} = loadWorker(['firebase-functions-internal']);
  await worker(event);
  assert.equal(calls.initialized, 1);
  assert.equal(calls.queued, 1);
  assert.equal(calls.reconciled, 1);
  assert.ok(admin.apps.some(app => app.name === '[DEFAULT]'));
});

test('existing default app is reused on later events', async () => {
  const {worker, calls} = loadWorker(['[DEFAULT]']);
  await worker(event);
  await worker(event);
  assert.equal(calls.initialized, 0);
  assert.equal(calls.queued, 2);
  assert.equal(calls.reconciled, 2);
});

test('out-of-scope rental changes have no database or payment effects', async () => {
  const {worker, calls} = loadWorker(['firebase-functions-internal']);
  await worker({...event, data: {after: {data: () => ({scope: 'OTHER'})}, before: {data: () => undefined}}});
  assert.deepEqual(calls, {initialized: 0, queued: 0, reconciled: 0});
});
