/* eslint-env node */
const crypto = require('node:crypto');
const MAX_REFERENCE = 9999999;
const BLOCK_SIZE = 100;
const validReference = value => typeof value === 'string' && /^R\d{7}$/.test(value);
const referenceForNumber = value => {
  if (!Number.isInteger(value) || value < 0 || value > MAX_REFERENCE) throw new RangeError('Reference range exhausted.');
  return `R${String(value).padStart(7, '0')}`;
};
const key = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
function createCustomerReferenceRegistry({db, now = Date.now, fail = (status, code, message) => {
  throw Object.assign(new Error(message), {status, code});
}}) {
  const counter = db.collection('customerReferenceCounters').doc('global');
  const leases = db.collection('customerReferenceLeases');
  const claims = db.collection('customerReferenceClaims');
  const transactions = db.collection('customerReferenceTransactions');
  const identity = value => typeof value === 'string' && /^[A-Za-z0-9_-]{8,120}$/.test(value);
  const nextNumber = snapshot => {
    const next = snapshot.exists ? snapshot.data().nextNumber : 0;
    if (!Number.isInteger(next) || next < 0 || next > MAX_REFERENCE + 1) fail(409, 'reference-counter', 'Reference allocation needs review.');
    if (next > MAX_REFERENCE) fail(409, 'reference-exhausted', 'Reference numbers are exhausted. Contact support.');
    return next;
  };
  async function allocateBlock(installation, requestId) {
    if (!identity(installation.id) || !identity(requestId)) fail(400, 'reference-request', 'Invalid reference allocation request.');
    const ref = leases.doc(key({installationId: installation.id, requestId}));
    return db.runTransaction(async tx => {
      const previous = await tx.get(ref);
      if (previous.exists) return previous.data();
      const start = nextNumber(await tx.get(counter)), end = Math.min(start + BLOCK_SIZE - 1, MAX_REFERENCE);
      const block = {leaseId: requestId, installationId: installation.id, stationId: installation.stationId,
        start, end, createdAt: new Date(now()).toISOString()};
      tx.create(ref, block); tx.set(counter, {nextNumber: end + 1, updatedAt: new Date(now()).toISOString()});
      return block;
    });
  }
  async function claim(installation, input) {
    if (input.customerReference === undefined && input.referenceLeaseId === undefined) return null;
    if (!validReference(input.customerReference) || !identity(input.referenceLeaseId) || !identity(input.transactionId))
      fail(400, 'reference-format', 'Invalid customer reference.');
    const ref = claims.doc(input.customerReference), transactionRef = transactions.doc(key({installationId: installation.id, transactionId: input.transactionId}));
    const leaseRef = leases.doc(key({installationId: installation.id, requestId: input.referenceLeaseId}));
    return db.runTransaction(async tx => {
      const [lease, previous, transaction] = await Promise.all([tx.get(leaseRef), tx.get(ref), tx.get(transactionRef)]);
      const block = lease.data(), number = Number(input.customerReference.slice(1));
      if (!block || block.installationId !== installation.id || !Number.isInteger(block.start) || !Number.isInteger(block.end) ||
          block.start < 0 || block.end > MAX_REFERENCE || number < block.start || number > block.end)
        fail(409, 'reference-lease', 'This customer reference was not allocated to this kiosk.');
      if (previous.exists && (previous.data().installationId !== installation.id || previous.data().transactionId !== input.transactionId) ||
          transaction.exists && transaction.data().customerReference !== input.customerReference)
        fail(409, 'reference-reused', 'The customer reference already belongs to another transaction.');
      if (!previous.exists) {
        const binding = {customerReference: input.customerReference, transactionId: input.transactionId,
          installationId: installation.id, stationId: installation.stationId, referenceLeaseId: input.referenceLeaseId,
          createdAt: new Date(now()).toISOString()};
        tx.create(ref, binding); tx.create(transactionRef, binding);
      }
      return input.customerReference;
    });
  }
  async function allocateOne(installation, transactionId) {
    if (!identity(installation.id) || !identity(transactionId)) fail(400, 'reference-request', 'Invalid reference allocation request.');
    const transactionRef = transactions.doc(key({installationId: installation.id, transactionId}));
    return db.runTransaction(async tx => {
      const previous = await tx.get(transactionRef);
      if (previous.exists) return previous.data().customerReference;
      const number = nextNumber(await tx.get(counter)), customerReference = referenceForNumber(number);
      const ref = claims.doc(customerReference);
      if ((await tx.get(ref)).exists) fail(409, 'reference-counter', 'Reference allocation needs review.');
      const binding = {customerReference, transactionId, installationId: installation.id, stationId: installation.stationId,
        createdAt: new Date(now()).toISOString()};
      tx.create(ref, binding); tx.create(transactionRef, binding);
      tx.set(counter, {nextNumber: number + 1, updatedAt: new Date(now()).toISOString()});
      return customerReference;
    });
  }
  return {allocateBlock, allocateOne, claim};
}
module.exports = {createCustomerReferenceRegistry, validReference, referenceForNumber, MAX_REFERENCE, BLOCK_SIZE};
