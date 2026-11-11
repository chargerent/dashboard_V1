/* eslint-env node */
const {millis} = require('./ctf7Rental');
// A missing ACK can never authorize another motor command after observed removal.
// Two independently queried post-dispatch inventories are a separate proof type.
function inventoryAbsenceProven(event) {
  const attempts = event.attempts;
  if (event.vendor !== 'besiter' || !Array.isArray(attempts) || !attempts.length) return false;
  const last = attempts.at(-1), proof = last.inventoryEvidence;
  if (last.status !== 'succeeded' || last.confirmationSource !== 'correlated_inventory_absence' ||
      last.board !== event.board || last.slot !== event.slot || last.chargerId !== event.chargerId ||
      !/^[A-Za-z0-9_-]{8,120}$/.test(last.requestId || '') || !proof || proof.requestId !== last.requestId ||
      proof.board !== event.board || proof.slot !== event.slot || proof.chargerId !== event.chargerId ||
      !Number.isSafeInteger(proof.observations) || proof.observations < 2 ||
      ![proof.dispatchAt, proof.firstObservedAt, proof.lastObservedAt].every(value => Number.isSafeInteger(value) && value > 0) ||
      proof.firstObservedAt < proof.dispatchAt + 5000 || proof.lastObservedAt - proof.firstObservedAt < 500 ||
      millis(event.occurredAt) < proof.lastObservedAt || millis(event.occurredAt) - proof.lastObservedAt > 5000) return false;
  return attempts.slice(0, -1).every(attempt => attempt.status === 'failed');
}
module.exports = {inventoryAbsenceProven};
