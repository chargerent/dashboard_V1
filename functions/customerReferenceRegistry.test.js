/* eslint-env node */
const test = require('node:test');
const assert = require('node:assert/strict');
const {FakeDb} = require('./testsupport/ctf7FakeDb');
const {createCustomerReferenceRegistry, referenceForNumber, validReference, MAX_REFERENCE} = require('./customerReferenceRegistry');
const a = {id: 'installation-aaaaaaaa', stationId: 'US8008'}, b = {id: 'installation-bbbbbbbb', stationId: 'US8010'};
test('concurrent kiosks receive globally disjoint ranges and a retried request gets the exact same range', async () => {
  const db = new FakeDb(), service = createCustomerReferenceRegistry({db});
  const blocks = await Promise.all(Array.from({length: 60}, (_, i) => service.allocateBlock(i % 2 ? a : b, `request-${String(i).padStart(8, '0')}`)));
  const numbers = blocks.flatMap(v => Array.from({length: v.end - v.start + 1}, (_, i) => v.start + i));
  assert.equal(new Set(numbers).size, 6000);
  const retry = await service.allocateBlock(a, 'request-00000001');assert.deepEqual(retry, blocks[1]);
  assert.equal(db.rows.get('customerReferenceCounters/global').nextNumber, 6000);
});
test('references bind to exactly one transaction, including replay, cross-kiosk and changed-reference attempts', async () => {
  const db = new FakeDb(), service = createCustomerReferenceRegistry({db});
  const block = await service.allocateBlock(a, 'request-allocate-001');
  const input = {customerReference: referenceForNumber(block.start), referenceLeaseId: block.leaseId, transactionId: 'transaction-00000001'};
  assert.equal(await service.claim(a, input), 'R0000000');assert.equal(await service.claim(a, input), 'R0000000');
  await assert.rejects(service.claim(a, {...input, transactionId: 'transaction-00000002'}), /already belongs/);
  await assert.rejects(service.claim(a, {...input, customerReference: 'R0000001'}), /already belongs/);
  await assert.rejects(service.claim(b, input), /not allocated/);
  await assert.rejects(service.claim(a, {...input, customerReference: 'R0000100'}), /not allocated/);
  assert.equal([...db.rows.keys()].filter(k => k.startsWith('customerReferenceClaims/')).length, 1);
});
test('range exhaustion stops allocation without wrapping or reusing abandoned references', async () => {
  const db = new FakeDb();db.rows.set('customerReferenceCounters/global', {nextNumber: MAX_REFERENCE});
  const service = createCustomerReferenceRegistry({db});const last = await service.allocateBlock(a, 'request-last-0001');
  assert.equal(last.start, MAX_REFERENCE);assert.equal(last.end, MAX_REFERENCE);
  assert.equal(referenceForNumber(last.end), 'R9999999');
  await assert.rejects(service.allocateBlock(b, 'request-last-0002'), /exhausted/);
  assert.deepEqual(await service.allocateBlock(a, 'request-last-0001'), last);
});
test('invalid requests and corrupted counters fail closed; legacy events remain valid without assigning new references', async () => {
  const db = new FakeDb(), service = createCustomerReferenceRegistry({db});
  assert.equal(await service.claim(a, {transactionId: 'old-transaction-001'}), null);
  await assert.rejects(service.allocateBlock(a, 'bad'), /Invalid/);
  await assert.rejects(service.claim(a, {customerReference: 'R12345678'}), /Invalid/);
  assert.equal(validReference('R1234567'), true);assert.equal(validReference('r1234567'), false);
  db.rows.set('customerReferenceCounters/global', {nextNumber: -1});
  await assert.rejects(service.allocateBlock(a, 'request-valid-0001'), /review/);
  assert.equal([...db.rows.keys()].filter(k => k.startsWith('customerReferenceLeases/')).length, 0);
});

test('online payments and offline leases share one counter and transaction retries retain the same reference', async () => {
  const db = new FakeDb(), service = createCustomerReferenceRegistry({db});
  assert.equal(await service.allocateOne(a, 'interaction-00000001'), 'R0000000');
  const block = await service.allocateBlock(b, 'request-allocate-001');
  assert.equal(block.start, 1);assert.equal(block.end, 100);
  assert.equal(await service.allocateOne(a, 'interaction-00000002'), 'R0000101');
  assert.equal(await service.allocateOne(a, 'interaction-00000001'), 'R0000000');
  assert.equal(db.rows.get('customerReferenceCounters/global').nextNumber, 102);
});
