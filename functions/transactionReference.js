/* eslint-env node */
const {validReference} = require('./customerReferenceRegistry');
// New rentals carry an allocated reference; historical rentals keep their exact old suffix.
function transactionReference(transactionId, customerReference) {
  if (customerReference !== undefined && customerReference !== null) {
    if (!validReference(customerReference)) throw new TypeError('Invalid customer reference.');
    return customerReference;
  }
  if (typeof transactionId !== 'string' || !/^[A-Za-z0-9_.:-]{1,200}$/.test(transactionId)) {
    throw new TypeError('A transaction ID is required.');
  }
  return transactionId.slice(-10).toUpperCase();
}
function paymentDescription(transactionId, stationId, customerReference) {
  if (!/^[A-Z]{2,3}\d{4}$/.test(stationId)) throw new TypeError('A station ID is required.');
  return `Chargerent ${stationId} rental - Ref ${transactionReference(transactionId, customerReference)}`;
}
function statementDescriptorSuffix(transactionId, customerReference) {
  const reference = transactionReference(transactionId, customerReference);
  // Stripe requires a letter in the suffix. New native transaction UUIDs meet
  // that rule; do not make settlement of an older numeric ID fail validation.
  return /[A-Z]/.test(reference) ? reference : null;
}
async function annotatePayment(client, intent, transactionId, stationId, customerReference) {
  const description = paymentDescription(transactionId, stationId, customerReference);
  if (intent.description !== description) await client.paymentIntents.update(intent.id, {description});
  // Charge descriptions are a creation-time snapshot. Annotate the existing
  // Charge too, so Dashboard payment search finds the same reference.
  const charge = intent.latest_charge;
  const chargeId = typeof charge === 'string' ? charge : charge?.id;
  if (chargeId && (typeof charge !== 'object' || charge.description !== description)) {
    await client.charges.update(chargeId, {description});
  }
}
module.exports = {transactionReference, paymentDescription, statementDescriptorSuffix, annotatePayment};
