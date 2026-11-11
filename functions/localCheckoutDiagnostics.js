/* eslint-env node */
const crypto = require('node:crypto');
const {millis} = require('./ctf7Rental');
const identity = value => typeof value === 'string' && /^[A-Za-z0-9_-]{8,120}$/.test(value);
// Never persist raw SDK objects, HTTP bodies, headers, or payment/customer data.
function safeText(value, size = 240) {
  return String(value ?? '').replace(/(?:Bearer\s+\S+|(?:sk|rk|pk)_(?:live|test)_\w+|(?:pi|seti)_\w+_secret_\w+|(?:pst|pss|ek|sess)_[A-Za-z0-9_*]+)/gi, '[redacted]')
    .replace(/(authorization|password|client_secret|installationToken|secret|token)\s*[=:]\s*[^\s,;]+/gi, '$1=[redacted]')
    .replace(/https?:\/\/[^\s]+/gi, '[endpoint]')
    .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, '[email]')
    .replace(/\b(?:\d[ -]?){12,19}\b/g, '[number]').split('').map(c => c.charCodeAt(0) < 32 ? ' ' : c).join('').slice(0, size);
}
function failure(value) {
  if (!value || typeof value !== 'object') return null;
  return {stage: safeText(value.stage, 60), code: safeText(value.code, 100), category: safeText(value.category, 40),
    message: safeText(value.message), at: millis(value.at) ? new Date(millis(value.at)).toISOString() : null,
    causes: (Array.isArray(value.causes) ? value.causes : []).slice(0, 4).map(c => ({type: safeText(c.type, 100), code: safeText(c.code, 100), message: safeText(c.message)}))};
}
function diagnostic(input, now) {
  if (!input || !identity(input.transactionId) || !identity(input.eventId) || !millis(input.observedAt) ||
      Math.abs(now - millis(input.observedAt)) > 120000) throw new Error('diagnostic-identity-or-clock');
  return {transactionId: input.transactionId, eventId: input.eventId, observedAt: new Date(millis(input.observedAt)).toISOString(),
    createdAt: millis(input.createdAt) ? new Date(millis(input.createdAt)).toISOString() : null,
    phase: safeText(input.phase, 40), paymentCreation: safeText(input.paymentCreation || 'unknown', 40),
    paymentIntentId: /^pi_[A-Za-z0-9]+$/.test(input.paymentIntentId || '') ? input.paymentIntentId : null,
    cardProcessingStarted: input.cardProcessingStarted === false ? false : true,
    stripeOffline: input.stripeOffline === false ? false : true,
    offlinePaymentsCount: Number.isInteger(input.offlinePaymentsCount) ? input.offlinePaymentsCount : -1,
    forwardedPaymentsCount: Number.isInteger(input.forwardedPaymentsCount) ? input.forwardedPaymentsCount : -1,
    paymentWorkActive: input.paymentWorkActive !== false, localPaymentPresent: input.localPaymentPresent !== false,
    dispatchStarted: input.dispatchStarted !== false, attemptsCount: Number.isInteger(input.attemptsCount) ? input.attemptsCount : -1,
    failure: failure(input.failure), appVersion: safeText(input.appVersion, 60)};
}
function absenceEligible(doc, now) {
  const d = doc.diagnostics, e = doc.event;
  return !!d && e.type === 'failed' && !e.paymentIntentId && !doc.paymentIntentId && !doc.forwardedPaymentIntentId &&
    e.stripeOffline !== true && Array.isArray(e.attempts) && e.attempts.length === 0 &&
    d.transactionId === e.transactionId && d.eventId === e.eventId &&
    now - millis(d.receivedAt) <= 90000 && now - millis(d.observedAt) <= 120000 &&
    d.phase === 'failed' && !d.paymentIntentId && !d.stripeOffline && !d.cardProcessingStarted &&
    !d.paymentWorkActive && !d.localPaymentPresent && !d.dispatchStarted && d.attemptsCount === 0 &&
    d.offlinePaymentsCount === 0 && d.forwardedPaymentsCount === 0 &&
    ['preparing', 'requesting', 'unknown'].includes(d.paymentCreation) && d.failure?.stage === 'payment_creation' &&
    !!millis(d.createdAt) && millis(d.createdAt) <= millis(e.occurredAt) + 120000;
}
const digest = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
module.exports = {safeText, failure, diagnostic, absenceEligible, identity, digest};
