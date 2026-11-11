/* eslint-env node */
'use strict';
const {onDocumentWritten} = require('firebase-functions/v2/firestore');
const {onSchedule} = require('firebase-functions/v2/scheduler');
const {onRequest} = require('firebase-functions/v2/https');
const {defineSecret} = require('firebase-functions/params');
const admin = require('firebase-admin');
const Stripe = require('stripe');
const {createYyzSettlement, inScope, shouldEnqueue, validSignature} = require('./yyzStripeSettlement');
const stripeKey = defineSecret('STRIPE_CONNECT_SECRET_KEY');
const bridgeSecret = defineSecret('YYZ_BILLING_BRIDGE_SECRET');
const eventsSecret = defineSecret('STRIPE_YYZ_EVENTS_SECRET');
let engine;
function service() {
  if (!admin.apps.some(app => app.name === '[DEFAULT]')) admin.initializeApp();
  if (!engine) engine = createYyzSettlement({db: admin.firestore(), getStripe: () => {
    const key = stripeKey.value().trim();
    if (!key.startsWith('sk_live_')) throw Error('live-stripe-credential-required');
    return new Stripe(key, {maxNetworkRetries: 2, timeout: 20000});
  }});
  return engine;
}
exports.yyzStripe_returnChanged = onDocumentWritten({document: 'rentals/{rentalId}', region: 'us-central1',
  secrets: [stripeKey], timeoutSeconds: 120, maxInstances: 3, concurrency: 1, retry: true}, async event => {
  const after = event.data?.after.data(), before = event.data?.before.data();
  if (!inScope(after, event.params.rentalId) || !shouldEnqueue(before, after)) return;
  await service().enqueue(event.params.rentalId);
  await service().reconcile(event.params.rentalId);
});
exports.yyzStripe_reconcile = onSchedule({schedule: 'every 1 minutes', region: 'us-central1',
  secrets: [stripeKey], timeoutSeconds: 300, maxInstances: 1}, async () => {
  const result = await service().tick();
  if (result.failed) console.warn('YYZ Stripe reconciliation requires retry', result);
});
exports.yyzStripe_billingProof = onRequest({region: 'us-central1', secrets: [bridgeSecret],
  timeoutSeconds: 60, maxInstances: 3, invoker: 'public'}, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const raw = req.rawBody?.toString('utf8') || JSON.stringify(req.body);
  if (req.method !== 'POST' || !validSignature(bridgeSecret.value(), req.get('x-chargerent-timestamp'),
      raw, req.get('x-chargerent-signature'))) return res.status(401).json({error: 'unauthorized'});
  try {
    const proofs = await service().proofs(req.body?.requests);
    return res.json({version: 'yyz-deposit-v1-20261028', proofs});
  } catch {
    return res.status(400).json({error: 'invalid-proof-request'});
  }
});
exports.yyzStripe_events = onRequest({region: 'us-central1', secrets: [eventsSecret],
  timeoutSeconds: 60, maxInstances: 3, invoker: 'public'}, async (req, res) => {
  if (req.method !== 'POST') return res.status(405).end();
  let event;
  try { event = Stripe.webhooks.constructEvent(req.rawBody, req.get('stripe-signature'), eventsSecret.value()); }
  catch { return res.status(400).json({error: 'invalid-signature'}); }
  try {
    await service().receiveStripeEvent(event);
    return res.json({received: true});
  } catch {
    return res.status(503).json({error: 'retry-later'});
  }
});
