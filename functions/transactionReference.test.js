/* eslint-env node */
const test = require('node:test');
const assert = require('node:assert/strict');
const {transactionReference, paymentDescription, statementDescriptorSuffix, annotatePayment} = require('./transactionReference');
const ID = '798ea2ba-ef05-4ab6-83bc-a17b2c3d4e5f';
test('allocated references override UUID tails consistently without changing the internal transaction identity', () => {
  assert.equal(transactionReference(ID, 'R1234567'), 'R1234567');
  assert.equal(paymentDescription(ID, 'US8008', 'R1234567'), 'Chargerent US8008 rental - Ref R1234567');
  assert.equal(statementDescriptorSuffix(ID, 'R1234567'), 'R1234567');
  assert.equal(`CHARGERENT* ${statementDescriptorSuffix(ID, 'R1234567')}`.length, 20);
  for (const ref of ['', 'R123456', 'R12345678', 'r1234567', '1234567']) assert.throws(() => transactionReference(ID, ref));
});
test('reference preserves the last ten characters, with bank-statement case normalization', () => {
  assert.equal(transactionReference(ID), '7B2C3D4E5F');
  assert.equal(paymentDescription(ID, 'US8012'), 'Chargerent US8012 rental - Ref 7B2C3D4E5F');
  assert.equal(`CHARGERENT* ${statementDescriptorSuffix(ID)}`.length, 22);
  assert.equal(statementDescriptorSuffix('old-1234567890'), null);
  for (const value of [null, '', 'bad/id', 'x'.repeat(201)]) assert.throws(() => transactionReference(value));
});
test('annotation adds searchable descriptions to the intent and charge without changing identifiers or metadata', async () => {
  const calls = [], intent = {id: 'pi_existing', description: 'old', metadata: {chargerent_local_transaction: ID},
    latest_charge: {id: 'ch_existing', description: 'old'}};
  const before = structuredClone(intent.metadata);
  const client = {paymentIntents: {update: async (...args) => calls.push(['intent', ...args])},
    charges: {update: async (...args) => calls.push(['charge', ...args])}};
  await annotatePayment(client, intent, ID, 'US8012');
  assert.deepEqual(calls, [['intent', 'pi_existing', {description: paymentDescription(ID, 'US8012')}],
    ['charge', 'ch_existing', {description: paymentDescription(ID, 'US8012')}]]);
  assert.deepEqual(intent.metadata, before);
  calls.length = 0; intent.description = intent.latest_charge.description = paymentDescription(ID, 'US8012');
  await annotatePayment(client, intent, ID, 'US8012'); assert.deepEqual(calls, []);
});
