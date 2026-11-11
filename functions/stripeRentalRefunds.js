/* eslint-env node */
const crypto = require('node:crypto');
const text = value => typeof value === 'string' ? value.trim() : '';
const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const objectId = value => typeof value === 'string' ? value : value?.id;
const validIntent = value => /^pi_[A-Za-z0-9_]+$/.test(value || '');
const cents = value => Number.isSafeInteger(value) && value >= 0;
const terminal = state => ['succeeded', 'failed', 'partially_succeeded'].includes(state);
const refundStatuses = new Set(['succeeded', 'pending', 'requires_action', 'failed', 'canceled']);
const fail = (code, message) => { throw new StripeRentalRefundError(code, message); };
class StripeRentalRefundError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
function stripeRental(rental) {
  return ['STRIPE', 'STRIPETERMINAL'].includes(text(rental.gateway).toUpperCase()) ||
    [rental.paymentIntentId, rental.paymentintentid, rental.transactionid, rental.transactionId, rental.orderid, rental.rawid].some(validIntent);
}
function assertRefundAccess(rental, auth) {
  if (!auth?.uid) fail('unauthenticated', 'Sign in before requesting a refund.');
  if (auth.isAdmin === true) return;
  const client = text(auth.profile?.clientId).toUpperCase();
  // Never infer historical billing ownership from the station's current client.
  if (!client || client !== text(rental.clientId || rental.clientid).toUpperCase() ||
      auth.profile?.features?.rentals !== true || auth.profile?.commands?.refund !== true) {
    fail('permission-denied', 'You do not have refund permission for this rental.');
  }
}
function assertClosed(rental) {
  if (!stripeRental(rental)) fail('failed-precondition', 'This rental is not a Stripe payment.');
  if (!['returned', 'purchased', 'refunded'].includes(text(rental.status).toLowerCase())) {
    fail('failed-precondition', 'Finish the rental and its billing before refunding a captured payment.');
  }
  if (rental.billingOwner === 'local_station_v1' && rental.localSettlement?.state !== 'completed') {
    fail('failed-precondition', 'Rental billing is still being settled. Try again after settlement.');
  }
}
function paymentIdentity(rental, rentalId) {
  const ids = [rental.paymentIntentId, rental.paymentintentid, rental.transactionid,
    rental.transactionId, rental.orderid, rental.rawid, rentalId].filter(validIntent);
  if (new Set(ids).size !== 1) fail('failed-precondition', 'The original Stripe payment cannot be identified uniquely.');
  const finalId = text(rental.finalPaymentIntentId);
  if (finalId && (!validIntent(finalId) || finalId === ids[0])) {
    fail('failed-precondition', 'The final rental payment needs reconciliation.');
  }
  return {primary: ids[0], finalId};
}
function rentalVersion(rental) {
  return hash([rental.status, rental.billingOwner || '', rental.rentalStationid,
    rental.returnTime || '', rental.paymentIntentId || '', rental.finalPaymentIntentId || '',
    rental.paymentintentid || '', rental.transactionid || '', rental.transactionId || '',
    rental.orderid || '', rental.rawid || '', rental.clientId || rental.clientid || '',
    rental.stripeAccountId || '', rental.stripeMode || '', rental.localSettlement || null]);
}
function publicOperation(op) {
  return {requestId: op.requestId, state: op.state, amountCents: op.amountCents,
    refundedCents: op.payments.filter(p => p.status === 'succeeded').reduce((sum, p) => sum + p.amount, 0),
    currency: op.currency, rentalId: op.rentalId, remainingCents: op.remainingCents,
    totalRefundedCents: op.totalRefundedCents,
    message: op.state === 'succeeded' ? 'Stripe confirmed the refund.' :
      op.state === 'partially_succeeded' ? 'Some refund payments failed. Review the updated refundable balance.' :
      op.state === 'failed' ? 'Stripe did not complete this refund. Review the updated balance before trying again.' :
      op.state === 'needs_review' ? 'The refund needs reconciliation. Another refund is blocked to prevent duplication.' :
      'The refund is pending Stripe confirmation. You can close this window; its status will update automatically.'};
}

function createStripeRentalRefunds({db, sources, now = Date.now}) {
  const rentals = db.collection('rentals'), operations = db.collection('stripeRentalRefunds');
  const locks = db.collection('stripeRefundPaymentLocks'), queue = db.collection('stripeRefundQueue');
  const stamp = () => new Date(now()).toISOString();
  async function load(rentalId, auth) {
    if (typeof rentalId !== 'string' || !/^[A-Za-z0-9_.:-]{1,200}$/.test(rentalId)) {
      fail('invalid-argument', 'Choose a saved rental.');
    }
    const snap = await rentals.doc(rentalId).get();
    if (!snap.exists) fail('not-found', 'Rental not found.');
    const rental = snap.data(); assertRefundAccess(rental, auth); return rental;
  }
  async function resolve(rental, rentalId, pinned = null) {
    const identity = paymentIdentity(rental, rentalId);
    const interactions = await db.collection('kioskTerminalInteractions')
      .where('paymentIntentId', '==', identity.primary).limit(2).get();
    if (interactions.docs.length > 1) fail('failed-precondition', 'The payment has conflicting rental interactions.');
    const interaction = interactions.docs[0]?.data() || {};
    const accounts = [rental.stripeAccountId, interaction.stripeAccountId, pinned?.accountId].filter(Boolean);
    const modes = [rental.stripeMode, interaction.stripeMode, pinned?.mode].filter(Boolean);
    if (new Set(accounts).size > 1 || new Set(modes).size > 1 ||
        accounts.some(id => !/^acct_[A-Za-z0-9]+$/.test(id)) || modes.some(mode => !['live', 'test'].includes(mode))) {
      fail('failed-precondition', 'The original Stripe account or payment mode needs reconciliation.');
    }
    const matches = new Map(); let unresolved = false;
    for (const source of sources) {
      if (modes[0] && modes[0] !== source.mode) continue;
      try {
        const client = await source.getClient();
        const account = await client.accounts.retrieve();
        if (!/^acct_[A-Za-z0-9]+$/.test(account?.id || '')) throw new Error('account');
        if (accounts[0] && account.id !== accounts[0]) continue;
        let intent;
        try { intent = await client.paymentIntents.retrieve(identity.primary, {expand: ['latest_charge']}); }
        catch (error) { if (error.code === 'resource_missing' && Number(error.statusCode) === 404) continue; throw error; }
        if (intent.id !== identity.primary || intent.livemode !== (source.mode === 'live')) throw new Error('mode');
        const station = intent.metadata?.chargerent_station_id || intent.metadata?.stationid;
        if (station && station !== rental.rentalStationid) fail('failed-precondition', 'The Stripe payment belongs to a different station.');
        matches.set(`${account.id}:${source.mode}`, {client, accountId: account.id, mode: source.mode, identity, intent});
      } catch (error) {
        if (error instanceof StripeRentalRefundError) throw error;
        unresolved = true;
      }
    }
    if (matches.size !== 1 || ((!accounts[0] || !modes[0]) && unresolved)) {
      fail('failed-precondition', 'The original Stripe account is unavailable or ambiguous. Configure its credentials before refunding.');
    }
    return [...matches.values()][0];
  }
  async function listRefunds(client, paymentId) {
    const result = []; let after;
    for (let page = 0; page < 20; page++) {
      const rows = await client.refunds.list({payment_intent: paymentId, limit: 100, ...(after ? {starting_after: after} : {})});
      if (!Array.isArray(rows.data)) fail('unavailable', 'Stripe refund history is unavailable.');
      result.push(...rows.data);
      if (!rows.has_more) return result;
      const next = rows.data.at(-1)?.id;
      if (!next || next === after) break;
      after = next;
    }
    fail('failed-precondition', 'Stripe refund history needs reconciliation.');
  }
  async function observe(resolved, rental, rentalId) {
    const {client, identity, mode} = resolved;
    const ids = [identity.primary, identity.finalId].filter(Boolean), payments = [];
    let channel = 'online';
    for (const id of ids) {
      const pi = await client.paymentIntents.retrieve(id, {expand: ['latest_charge']});
      if (pi.id !== id || pi.livemode !== (mode === 'live') || !['usd', 'cad', 'eur'].includes(pi.currency) ||
          !cents(pi.amount_received) || !cents(pi.amount_capturable) || pi.amount_capturable !== 0 ||
          !['succeeded', 'canceled'].includes(pi.status)) {
        fail('failed-precondition', 'The payment has not finished settling. Uncaptured holds are not refunds.');
      }
      if (id === identity.finalId &&
          (![rentalId, identity.primary].includes(pi.metadata?.chargerent_rental) ||
          rental.billingOwner !== 'local_station_v1' || pi.metadata?.billing_owner !== 'local_station_v1')) {
        fail('failed-precondition', 'The final payment is not verified as belonging to this rental.');
      }
      let charge = pi.latest_charge;
      if (typeof charge === 'string') charge = await client.charges.retrieve(charge);
      if (id === identity.primary && charge?.payment_method_details?.type === 'card_present') channel = 'reader';
      if (pi.status === 'canceled' && pi.amount_received === 0) {
        if (charge && charge.amount_captured !== 0) fail('failed-precondition', 'The canceled payment needs reconciliation.');
        payments.push({id, currency: pi.currency, chargeId: null, captured: 0, refunded: 0, reserved: 0, manual: 0, refunds: []}); continue;
      }
      if (!charge || !/^ch_[A-Za-z0-9]+$/.test(charge.id || '') || objectId(charge.payment_intent) !== id ||
          charge.currency !== pi.currency || charge.livemode !== pi.livemode || charge.paid !== true ||
          charge.captured !== true || !cents(charge.amount_refunded) ||
          charge.amount_captured !== pi.amount_received || charge.disputed === true) {
        fail('failed-precondition', 'Stripe has not verified an undisputed captured payment for this rental.');
      }
      const refunds = await listRefunds(client, id), seen = new Set();
      let refunded = 0, reserved = 0, manual = 0;
      for (const refund of refunds) {
        if (!/^re_[A-Za-z0-9]+$/.test(refund.id || '') || seen.has(refund.id) ||
            objectId(refund.payment_intent) !== id || objectId(refund.charge) !== charge.id ||
            refund.currency !== pi.currency || !cents(refund.amount) || !refundStatuses.has(refund.status)) {
          fail('failed-precondition', 'The Stripe refund history does not match this payment.');
        }
        seen.add(refund.id);
        if (refund.status === 'succeeded') {
          refunded += refund.amount;
          if (refund.metadata?.chargerent_refund_request) manual += refund.amount;
        }
        if (['pending', 'requires_action'].includes(refund.status)) reserved += refund.amount;
      }
      if (refunded + reserved > pi.amount_received || (!reserved && refunded !== charge.amount_refunded)) {
        fail('failed-precondition', 'Stripe refund totals need reconciliation.');
      }
      payments.push({id, chargeId: charge.id, currency: pi.currency, captured: pi.amount_received, refunded, reserved, manual, refunds});
    }
    if (new Set(payments.map(p => p.currency)).size !== 1) fail('failed-precondition', 'Rental payments use different currencies.');
    const captured = payments.reduce((sum, p) => sum + p.captured, 0);
    const refunded = payments.reduce((sum, p) => sum + p.refunded, 0);
    const pending = payments.reduce((sum, p) => sum + p.reserved, 0);
    const remaining = captured - refunded - pending;
    if (![captured, refunded, pending, remaining].every(cents)) fail('failed-precondition', 'Stripe amounts need reconciliation.');
    // An automatically captured initial QR fee can precede a second charge by
    // the legacy billing owner. A physical return alone cannot certify its end.
    if (rental.billingOwner !== 'local_station_v1' && resolved.intent.status === 'succeeded' &&
        resolved.intent.capture_method !== 'manual' &&
        !(rental.paymentSettlement?.status === 'completed' &&
          cents(rental.paymentSettlement.finalChargeCents) && cents(rental.paymentSettlement.refundCents) &&
          rental.paymentSettlement.finalChargeCents + rental.paymentSettlement.refundCents === captured)) {
      fail('failed-precondition', 'The initial online payment is captured, but final rental billing has not been verified. Reconcile its final payment before refunding.');
    }
    return {payments, captured, refunded, pending, remaining, channel, currency: payments[0].currency,
      version: hash([rentalVersion(rental), resolved.accountId, mode,
        payments.map(p => [p.id, p.chargeId, p.captured, p.refunded, p.reserved])])};
  }
  async function preview(data, auth) {
    const rental = await load(data.rentalId, auth); assertClosed(rental);
    const resolved = await resolve(rental, data.rentalId);
    const balance = await observe(resolved, rental, data.rentalId);
    return {rentalId: data.rentalId, channel: balance.channel, currency: balance.currency,
      capturedCents: balance.captured, refundedCents: balance.refunded, pendingCents: balance.pending,
      remainingCents: balance.remaining, quoteVersion: balance.version,
      blocked: Boolean(rental.stripeRefund?.activeRequestId || balance.pending),
      activeRequestId: rental.stripeRefund?.activeRequestId || null};
  }
  async function start(data, auth) {
    const rental = await load(data.rentalId, auth);
    if (typeof data.requestId !== 'string' || !/^[A-Za-z0-9_-]{16,100}$/.test(data.requestId)) fail('invalid-argument', 'A refund request identity is required.');
    const full = data.amount === 'full';
    if (!full && (!cents(data.amountCents) || !data.amountCents)) fail('invalid-argument', 'Enter a positive refund amount in cents.');
    const id = hash([data.rentalId, data.requestId]);
    const existing = (await operations.doc(id).get()).data();
    const requestFingerprint = hash([data.rentalId, full ? 'full' : data.amountCents]);
    if (existing) {
      if (existing.requestFingerprint !== requestFingerprint) fail('already-exists', 'This refund identity was already used with a different amount.');
      await run(id); return status({rentalId: data.rentalId, requestId: data.requestId}, auth);
    }
    assertClosed(rental);
    const resolved = await resolve(rental, data.rentalId);
    const balance = await observe(resolved, rental, data.rentalId);
    if (data.quoteVersion !== balance.version) fail('aborted', 'The refundable balance changed. Refresh it before confirming.');
    if (balance.pending) fail('failed-precondition', 'A Stripe refund is still pending for this payment.');
    const amount = full ? balance.remaining : data.amountCents;
    if (!amount || amount > balance.remaining) fail('invalid-argument', 'The refund exceeds the remaining captured balance.');
    let due = amount;
    const payments = [...balance.payments].reverse().flatMap(p => {
      const part = Math.min(due, p.captured - p.refunded); due -= part;
      return part ? [{id: p.id, chargeId: p.chargeId, amount: part, status: 'ready', refundId: null}] : [];
    });
    const lockIds = balance.payments.map(p => hash([resolved.accountId, resolved.mode, p.id]));
    await db.runTransaction(async tx => {
      const current = (await tx.get(rentals.doc(data.rentalId))).data();
      const prior = (await tx.get(operations.doc(id))).data();
      const held = await Promise.all(lockIds.map(key => tx.get(locks.doc(key))));
      assertRefundAccess(current, auth); assertClosed(current);
      if (prior) { if (prior.requestFingerprint !== requestFingerprint) fail('already-exists', 'Refund identity reused.'); return; }
      if (rentalVersion(current) !== rentalVersion(rental)) fail('aborted', 'Rental billing changed. Refresh before refunding.');
      if (current.stripeRefund?.activeRequestId || held.some(s => s.exists && s.data().operationId !== id)) {
        fail('already-exists', 'Another refund for this payment is still being processed.');
      }
      const op = {id, requestId: data.requestId, requestFingerprint, rentalId: data.rentalId,
        accountId: resolved.accountId, mode: resolved.mode, currency: balance.currency,
        primary: resolved.identity.primary, finalId: resolved.identity.finalId, lockIds, payments,
        amountCents: amount, state: 'processing', requestedBy: auth.uid,
        createdAt: stamp(), updatedAt: stamp(), leaseUntil: null};
      tx.create(operations.doc(id), op);
      for (const key of lockIds) tx.set(locks.doc(key), {operationId: id});
      tx.update(rentals.doc(data.rentalId), {refundStatus: 'pending', stripeRefund: {...current.stripeRefund,
        activeRequestId: data.requestId, lastRequestId: data.requestId, state: 'processing'}});
      tx.set(queue.doc(id), {dueAt: stamp()});
    });
    await run(id); return status({rentalId: data.rentalId, requestId: data.requestId}, auth);
  }
  async function run(id) {
    const lease = crypto.randomUUID();
    let op = await db.runTransaction(async tx => {
      const current = (await tx.get(operations.doc(id))).data();
      if (!current || terminal(current.state) || Date.parse(current.leaseUntil) > now()) return null;
      tx.update(operations.doc(id), {lease, leaseUntil: new Date(now() + 120000).toISOString()});
      return current;
    });
    if (!op) return;
    try {
      const rental = (await rentals.doc(op.rentalId).get()).data();
      const resolved = await resolve(rental, op.rentalId, op);
      if (resolved.identity.primary !== op.primary || resolved.identity.finalId !== op.finalId) throw new Error('identity');
      for (const payment of op.payments) {
        if (['succeeded', 'failed', 'canceled'].includes(payment.status)) continue;
        let refund;
        if (payment.refundId) refund = await resolved.client.refunds.retrieve(payment.refundId);
        else {
          const found = (await listRefunds(resolved.client, payment.id))
            .filter(r => r.metadata?.chargerent_refund_request === id);
          if (found.length > 1) throw new Error('duplicate-refund');
          refund = found[0];
          if (!refund) {
            if (payment.submittedAt && now() - Date.parse(payment.submittedAt) > 23 * 3600000) {
              op.state = 'needs_review'; continue;
            }
            // Save intent before the network call; a lost response must retain
            // the same parameters and key, including across process crashes.
            payment.submittedAt = payment.submittedAt || stamp();
            await saveProgress(op, lease);
            try {
              refund = await resolved.client.refunds.create({payment_intent: payment.id, amount: payment.amount,
                metadata: {chargerent_refund_request: id, chargerent_rental: op.rentalId}},
              {idempotencyKey: `dashboard-refund-${id}-${payment.id}`});
            } catch (error) {
              if (error.type === 'StripeInvalidRequestError' &&
                  !['idempotency_key_in_use', 'lock_timeout'].includes(error.code) &&
                  Number(error.statusCode) >= 400 && Number(error.statusCode) < 500 &&
                  Number(error.statusCode) !== 409 && Number(error.statusCode) !== 429) {
                payment.status = 'failed'; payment.errorCode = text(error.code).slice(0, 100) || 'refund-rejected'; continue;
              }
              throw error;
            }
          }
        }
        if (!/^re_[A-Za-z0-9]+$/.test(refund.id || '') || objectId(refund.payment_intent) !== payment.id ||
            objectId(refund.charge) !== payment.chargeId || refund.amount !== payment.amount ||
            refund.currency !== op.currency || !refundStatuses.has(refund.status) ||
            refund.metadata?.chargerent_refund_request !== id) throw new Error('refund-result-mismatch');
        payment.refundId = refund.id; payment.status = refund.status;
        await saveProgress(op, lease);
      }
      if (op.payments.every(p => ['succeeded', 'failed', 'canceled'].includes(p.status))) {
        op.state = op.payments.every(p => p.status === 'succeeded') ? 'succeeded' :
          op.payments.some(p => p.status === 'succeeded') ? 'partially_succeeded' : 'failed';
      } else if (op.state !== 'needs_review') op.state = 'pending';
      const balance = await observe(resolved, rental, op.rentalId);
      await finish(op, lease, balance);
    } catch {
      if (op.state !== 'needs_review') op.state = 'reconciling';
      // Keep the payment locks and audit record on an ambiguous processor or
      // database failure. Neither a new request nor an expired key may replay it.
      await finish(op, lease, null);
    }
  }
  async function saveProgress(op, lease) {
    await db.runTransaction(async tx => {
      const current = (await tx.get(operations.doc(op.id))).data();
      if (current?.lease !== lease || Date.parse(current.leaseUntil) <= now()) throw new Error('lease');
      tx.update(operations.doc(op.id), {payments: op.payments, updatedAt: stamp()});
    });
  }
  async function finish(op, lease, balance) {
    await db.runTransaction(async tx => {
      const saved = (await tx.get(operations.doc(op.id))).data();
      const rental = (await tx.get(rentals.doc(op.rentalId))).data();
      if (saved?.lease !== lease) return;
      const done = terminal(op.state) && balance !== null;
      if (balance) { op.remainingCents = balance.remaining; op.totalRefundedCents = balance.refunded; }
      tx.update(operations.doc(op.id), {...op, state: balance ? op.state : op.state === 'needs_review' ? 'needs_review' : 'reconciling',
        updatedAt: stamp(), lease: null, leaseUntil: null});
      if (done) {
        for (const key of op.lockIds) tx.delete(locks.doc(key));
        tx.delete(queue.doc(op.id));
      } else tx.set(queue.doc(op.id), {dueAt: new Date(now() + 60000).toISOString()});
      const patch = {refundStatus: 'pending', stripeRefund: {...rental.stripeRefund, activeRequestId: done ? null : op.requestId,
        lastRequestId: op.requestId, state: done ? op.state : op.state === 'needs_review' ? 'needs_review' : 'pending',
        accountId: op.accountId, mode: op.mode, currency: op.currency, updatedAt: stamp()}};
      if (balance) {
        const manual = balance.payments.reduce((sum, p) => sum + p.manual, 0);
        Object.assign(patch, {stripeAccountId: op.accountId, stripeMode: op.mode,
          refundProvider: 'STRIPE', refundStatus: balance.pending ? 'pending' : balance.refunded > 0 ?
            balance.refunded === balance.captured ? 'refunded' : 'partially-refunded' : done ? 'refund-failed' : 'pending',
          refundAmount: balance.refunded / 100, refundCompleted: balance.refunded > 0,
          refundDate: stamp(), refundAdmin: op.requestedBy, manualRefundCents: manual,
          totalCaptured: balance.captured / 100, totalRefunded: balance.refunded / 100,
          totalCharged: (balance.captured - balance.refunded) / 100,
          ...(rental.paymentSettlement ? {paymentSettlement: {...rental.paymentSettlement,
            finalChargeCents: balance.captured - balance.refunded, refundCents: balance.refunded}} : {})});
        Object.assign(patch.stripeRefund, {remainingCents: balance.remaining, refundedCents: balance.refunded});
      }
      // Preserve the physical rental status, return time, pricing and financial owner.
      tx.update(rentals.doc(op.rentalId), patch);
    });
  }
  async function status(data, auth) {
    await load(data.rentalId, auth);
    if (!/^[A-Za-z0-9_-]{16,100}$/.test(data.requestId || '')) fail('invalid-argument', 'Choose a refund request.');
    const op = (await operations.doc(hash([data.rentalId, data.requestId])).get()).data();
    if (!op) fail('not-found', 'Refund request not found.');
    return publicOperation(op);
  }
  async function tick() {
    const due = await queue.where('dueAt', '<=', stamp()).limit(50).get();
    let failed = 0;
    for (const row of due.docs) { try { await run(row.id); } catch { failed++; } }
    return {processed: due.docs.length, failed};
  }
  return {preview, start, status, tick};
}
module.exports = {createStripeRentalRefunds, StripeRentalRefundError, assertRefundAccess};
