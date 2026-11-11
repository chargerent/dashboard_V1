/* eslint-env node */
const {safeText, failure, identity, digest} = require('./localCheckoutDiagnostics');
const {millis} = require('./ctf7Rental');
const STATES = {
  reader_recovery_requested: 'Card reader recovery requested', reader_recovery_succeeded: 'Card reader reconnected',
  reader_recovery_failed: 'Card reader recovery needs attention',
  ready: 'Ready for a rental', review: 'Rental selected', creating: 'Preparing payment',
  reserved: 'Charger reserved', reader_preparing: 'Preparing the card reader', payment_requesting: 'Creating payment',
  payment_created: 'Payment created', awaiting_payment: 'Waiting for a card', preparing: 'Preparing payment',
  waiting_for_input: 'Waiting for a card', checking: 'Checking charger availability', authorizing: 'Collecting card payment',
  processing: 'Processing payment', approved: 'Payment approved', offline_pending: 'Card payment stored; approval pending',
  releasing: 'Preparing charger release', dispensing: 'Dispensing charger', dispense_requested: 'Dispenser command sent',
  dispense_acknowledged: 'Dispenser result received; checking physical removal',
  dispense_succeeded: 'Dispenser confirmed charger release', dispense_failed: 'Dispenser rejected release',
  dispense_uncertain: 'Charger release needs inspection', succeeded: 'Charger released', failed: 'Checkout failed',
  declined: 'Payment declined', cancelled: 'Checkout canceled', recovering: 'Checking an uncertain charger release',
  card_declined: 'Payment declined',
  ui_receipt_visible: 'Receipt QR displayed on kiosk',
  ui_next_rental_preparing: 'Preparing the next unused card session while the receipt is displayed',
  ui_next_rental_ready: 'Next card session prepared; waiting for receipt dismissal',
  ui_next_rental_resumed: 'Receipt finished; resuming card collection',
  ui_return_resuming: 'Return confirmation finished; resuming the same unused card session',
  receipt_ready: 'Receipt ready', returning: 'Waiting for charger return', return_received: 'Charger return detected',
  return_recorded: 'Charger return recorded', payment_checking: 'Checking failed payment',
  payment_absence_wait: 'Confirming that payment was never created', payment_not_created: 'Confirmed: payment was never created',
  payment_voided: 'Payment authorization canceled', payment_refunded: 'Failed payment refunded',
  verification_pending: 'Payment or charger outcome needs inspection', settlement_completed: 'Rental payment settled',
  settlement_retry: 'Payment settlement will retry', ui_reload_requested: 'Reload UI requested',
  ui_reloaded: 'UI restored to the start screen', ui_reload_blocked: 'UI reset waiting for payment or charger reconciliation',
  ui_restored: 'UI redrawn; active checkout retained', reader_connected: 'Card reader connected',
  ui_admin_opened: 'Admin opened; stopping customer card collection',
  ui_admin_waiting: 'Admin waiting for checkout confirmation',
  ui_admin_ready: 'Reader paused; admin controls available',
  ui_admin_closed: 'Admin closed; customer rentals resuming',
  reader_not_connected: 'Card reader disconnected', reader_connecting: 'Connecting card reader',
  reader_reconnecting: 'Reconnecting card reader', reader_discovering: 'Looking for card reader',
  reader_connection_failed: 'Card reader connection failed',
  connection_token_requesting: 'Requesting reader connection token', connection_token_received: 'Reader connection token received',
  connection_token_failed: 'Reader connection token failed', reporting_failed: 'Reports queued while backend is unavailable',
  reporting_restored: 'Backend reporting restored', sdk_forwarded: 'Offline payment forwarded to Stripe',
  sdk_forwarding_failed: 'Offline payment forwarding failed', diagnostic_recovered: 'Saved checkout failure recovered from kiosk',
};
const timeoutForState = state => ({creating: 60000, preparing: 60000, reader_preparing: 60000, payment_requesting: 60000,
  processing: 90000, dispensing: 90000, releasing: 90000, dispense_requested: 90000, dispense_acknowledged: 90000,
  failed: 120000, recovering: 120000, payment_checking: 180000, payment_absence_wait: 180000})[state] || null;
function project(input, installation, now, source = 'android') {
  if (!identity(input.eventId) || !STATES[input.state] || !millis(input.occurredAt) || millis(input.occurredAt) > now + 120000 ||
      !Number.isSafeInteger(input.sequence) || input.sequence < 0 ||
      input.transactionId && !identity(input.transactionId)) throw new Error('invalid-activity-event');
  if (input.stationId && input.stationId !== installation.stationId || input.provisionId && input.provisionId !== installation.provisionId ||
      input.installationId && input.installationId !== installation.id) throw new Error('activity-assignment-mismatch');
  const state = input.state, error = failure(input.failure);
  const customerDecline = state === 'card_declined' || ['card_collection', 'card_confirmation'].includes(error?.stage) &&
    ['DECLINED_BY_STRIPE_API', 'CARD_DECLINED'].includes(error?.code);
  const severity = customerDecline || ['declined', 'cancelled'].includes(state) ? 'info' : error || /failed|uncertain|verification_pending|blocked/.test(state) ? 'error' : 'info';
  const details = {localState: state, sequence: input.sequence, appVersion: safeText(input.appVersion, 60),
    bootCount: Number.isInteger(input.bootCount) ? input.bootCount : null,
    elapsedMs: Number.isFinite(input.elapsedMs) && input.elapsedMs >= 0 ? Math.min(input.elapsedMs, 30 * 86400000) : null,
    failure: error, failureReason: error ? [error.stage, error.code, error.message].filter(Boolean).join(': ') : null};
  for (const field of ['paymentIntentId', 'customerReference', 'requestId', 'paymentCreation', 'money', 'readerState', 'operation']) {
    if (input[field]) details[field] = safeText(input[field], 120);
  }
  for (const field of ['board', 'physicalSlot', 'attemptNumber', 'httpStatus', 'offlinePaymentsCount', 'hardwareCode']) {
    if (Number.isInteger(input[field])) details[field] = input[field];
  }
  return {stationId: installation.stationId, provisionId: installation.provisionId, kioskGeneration: 'v2', gateway: 'STRIPE',
    state: 'point', category: 'interaction', source, sourceSurface: 'ui',
    type: customerDecline ? 'payment_declined' : error ? 'checkout_failed' : 'checkout_state_changed', severity,
    summary: customerDecline ? 'Payment declined' : STATES[state], page: state, previousValue: safeText(input.previousState, 60) || null,
    currentValue: state, occurredAt: new Date(millis(input.occurredAt)), receivedAt: new Date(now),
    expiresAt: new Date(now + 7 * 86400000), interactionId: input.transactionId || null,
    interactionKind: input.interactionKind === 'return' ? 'return' : 'rental', transactionId: input.transactionId || null,
    moduleId: safeText(input.moduleId, 80) || null, slot: Number.isInteger(input.slot) ? input.slot : null,
    chargerId: safeText(input.chargerId, 80) || null, details};
}
function createLocalStationActivity({db, now = Date.now}) {
  async function record(installation, input, source = 'android') {
    const items = input?.events;
    if (!Array.isArray(items) || !items.length || items.length > 30 || Buffer.byteLength(JSON.stringify(input)) > 65536) throw new Error('invalid-activity-batch');
    const projected = items.map(item => ({input: item, event: project(item, installation, now(), source),
      ref: db.collection('kioskEvents').doc(digest({installationId: installation.id, activityId: item.eventId})), fingerprint: digest(item)}));
    await db.runTransaction(async tx => {
      const kioskRef = db.collection('kiosks').doc(installation.provisionId);
      const kiosk = (await tx.get(kioskRef)).data();
      const existing = await Promise.all(projected.map(async item => (await tx.get(item.ref)).data()));
      if (!kiosk || kiosk.stationid !== installation.stationId) throw new Error('activity-station-changed');
      for (const item of projected) {
        const board = item.input.board;
        const module = Number.isInteger(board) && board > 0 ? kiosk.modules?.[kiosk.modules.length === 1 ? 0 : board - 1] :
          kiosk.modules?.find(m => String(m.id || m.moduleid) === item.input.moduleId) || kiosk.modules?.[0];
        if (module) item.event.moduleId = String(module.id || module.moduleid || item.event.moduleId || '');
      }
      projected.forEach((item, index) => {
        if (source === 'android' && existing[index] && existing[index].activityFingerprint !== item.fingerprint) throw new Error('activity-id-reused');
      });
      const fresh = projected.filter((_, index) => !existing[index]).sort((a, b) => a.input.sequence - b.input.sequence);
      projected.forEach((item, index) => { if (!existing[index]) tx.create(item.ref, {...item.event, activityFingerprint: item.fingerprint}); });
      let current = kiosk.localCheckout;
      for (const latest of fresh) if (source === 'android' && (current?.installationId !== installation.id || latest.input.sequence > (current?.sequence ?? -1))) {
        const old = current;
        const keepsStage = /^(reader_|connection_token_|reporting_|sdk_|receipt_|ui_receipt_|ui_next_rental_|ui_return_|diagnostic_|ui_admin_)/.test(latest.input.state);
        const next = {...latest.event, installationId: installation.id, sequence: latest.input.sequence,
          enteredAt: latest.event.occurredAt, receivedAt: new Date(now()), timeoutMs: timeoutForState(latest.input.state)};
        // Auxiliary network/reader events must not erase a stuck checkout stage.
        current = keepsStage && old?.installationId === installation.id ? {...old, sequence: next.sequence, receivedAt: next.receivedAt, latestDiagnostic: next} : next;
      }
      if (current && current !== kiosk.localCheckout) tx.set(kioskRef, {...kiosk, localCheckout: current});
    });
    return {ack: items.map(item => item.eventId)};
  }
  return {record};
}
module.exports = {createLocalStationActivity, project, STATES, timeoutForState};
