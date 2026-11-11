/* eslint-env node */
'use strict';
const crypto = require('node:crypto');
const {createStripeRentalRefunds} = require('./stripeRentalRefunds');
const STATIONS = new Set(['CA8000', 'CA8001', 'CA8003', 'CA8004', 'CA8005', 'CA8006', 'CA8007', 'CA8008']);
const ACCOUNT = 'acct_1BGtrxCUzeellHd0';
const VERSION = 'yyz-deposit-v1-20261028';
const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const ms = value => value?.toMillis?.() ?? Date.parse(String(value || ''));
const validId = value => /^pi_[A-Za-z0-9]+$/.test(value || '');
const cents = value => Number.isSafeInteger(value) && value >= 0;

function inScope(rental, id) {
  const ids = [id, rental?.paymentIntentId, rental?.transactionid, rental?.rawid, rental?.orderid].filter(validId);
  return validId(id) && new Set(ids).size === 1 && STATIONS.has(rental?.rentalStationid) &&
    rental?.rentalLocation === 'YYZ' && rental?.gateway === 'STRIPE' &&
    !['local_station_v1', 'amazon_v2'].includes(rental?.billingOwner) &&
    (!rental.stripeAccountId || rental.stripeAccountId === ACCOUNT) &&
    (!rental.stripeMode || rental.stripeMode === 'live');
}

function zeroReturn(rental) {
  const p = rental?.pricingAtStart;
  const start = ms(rental?.rentalTime), end = ms(rental?.returnTime);
  const deadline = ms(rental?.overdueTime);
  return rental?.status === 'returned' && ['kiosk', 'sweep-return'].includes(rental?.returnType) &&
    Number.isFinite(start) && Number.isFinite(end) && Number.isFinite(deadline) &&
    end >= start && end <= deadline && deadline <= start + 86400000 &&
    p?.kioskmode === 'LEASE' && p.currency === 'CAN' && Number(p.buyprice) === 35 &&
    Number(p.authamount) === 35 && Number(p.taxrate) === 0 &&
    Array.isArray(p.rate) && p.rate.length === 1 &&
    Number(p.rate[0].time) === 1440 && Number(p.rate[0].price) === 0;
}

function inputVersion(rental) {
  return hash([rental?.rentalStationid, rental?.rentalTime, rental?.returnTime || null,
    rental?.returnType || null, rental?.status, rental?.chargerid, rental?.rentalModuleid,
    rental?.rentalSlotid, rental?.pricingAtStart || null, rental?.overdueTime || null,
    rental?.refundStatus || null, rental?.stripeRefund?.updatedAt || null]);
}

function proofFor(rental, id) {
  if (!inScope(rental, id)) return null;
  const charger = String(rental.chargerid || rental.sn || '');
  const moduleId = String(rental.rentalModuleid || '');
  const slot = Number(rental.rentalSlotid);
  const confirmed = rental.exitStatus === 1 || rental.vendState === 'dispensed' ||
    (rental.rentalEvents || []).some(e => e.eventtype === 'vend_succeeded' && String(e.chargerid) === charger);
  return {rentalId: id, stationId: rental.rentalStationid, status: rental.status,
    rentalTime: rental.rentalTime, chargerId: confirmed && /^\d+$/.test(charger) ? charger : null,
    moduleId: confirmed && /^\d+$/.test(moduleId) ? moduleId : null,
    slot: confirmed && Number.isSafeInteger(slot) && slot > 0 ? slot : null,
    vendConfirmed: Boolean(confirmed), returnTime: rental.returnTime || null,
    returnStationId: rental.returnStationid || null, returnModuleId: rental.returnModuleid || null,
    returnSlot: rental.returnSlotid ?? null, returnType: rental.returnType || null,
    zeroReturn: zeroReturn(rental), overdueTime: rental.overdueTime || null,
    returnChargeCents: zeroReturn(rental) ? 0 :
      ['returned', 'purchased'].includes(rental.status) && rental.pricingAtStart?.kioskmode === 'LEASE' &&
      rental.pricingAtStart?.currency === 'CAN' && Number(rental.pricingAtStart?.buyprice) === 35 &&
      ms(rental.returnTime) > ms(rental.overdueTime) ? 3500 : null,
    inputVersion: inputVersion(rental), version: VERSION};
}

function bridgeSignature(secret, timestamp, raw) {
  return crypto.createHmac('sha256', secret).update(timestamp + '.' + raw).digest('hex');
}
function stripeEventPaymentId(event) {
  const object = event?.data?.object;
  if (['payment_intent.canceled', 'payment_intent.succeeded', 'payment_intent.amount_capturable_updated'].includes(event?.type)) return validId(object?.id) ? object.id : null;
  if (['charge.refunded', 'refund.updated'].includes(event?.type)) {
    const id = typeof object?.payment_intent === 'string' ? object.payment_intent : object?.payment_intent?.id;
    return validId(id) ? id : null;
  }
  return null;
}
function validSignature(secret, timestamp, raw, signature, now = Date.now()) {
  if (typeof secret !== 'string' || secret.length < 32 || !/^\d{13}$/.test(timestamp || '') ||
      Math.abs(now - Number(timestamp)) > 300000 || !/^[a-f0-9]{64}$/.test(signature || '')) return false;
  return crypto.timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(bridgeSignature(secret, timestamp, raw), 'hex'));
}

function shouldEnqueue(before, after) {
  if (!after) return false;
  if (!before || inputVersion(before) !== inputVersion(after)) return true;
  // Our observation changes observedAt. External stale whole-document writes
  // can change the displayed amounts without changing the physical lifecycle.
  if (before.stripeFinancials?.observedAt !== after.stripeFinancials?.observedAt) return false;
  return ['totalCharged', 'totalCaptured', 'totalRefunded', 'totalReleased', 'paymentResolution']
      .some(key => before[key] !== after[key]);
}

function createYyzSettlement({db, getStripe, getConfig, now = Date.now}) {
  let clientPromise;
  const refunds = createStripeRentalRefunds({db, sources: [{mode: 'live', getClient: stripeClient}], now});
  const auth = {uid: 'yyz-stripe-settlement-service', isAdmin: true};
  const stamp = () => new Date(now()).toISOString();
  async function stripeClient() {
    if (!clientPromise) clientPromise = Promise.resolve(getStripe()).then(async client => {
      if ((await client.accounts.retrieve()).id !== ACCOUNT) throw Error('original-account-mismatch');
      return client;
    }).catch(error => {clientPromise = null; throw error;});
    return clientPromise;
  }
  async function config() { return getConfig ? await getConfig() : (await db.doc('accounting/yyzStripeSettlement').get()).data(); }
  async function enqueue(id) {
    if (!validId(id)) return;
    await db.doc('yyzStripeQueue/' + id).set({dueAt: stamp(), generation: crypto.randomUUID()}, {merge: true});
  }
  async function receiveStripeEvent(event) {
    const id = stripeEventPaymentId(event);
    if (!id || event.livemode !== true || !/^evt_[A-Za-z0-9]+$/.test(event.id || '')) return {accepted: false};
    const receipt = db.doc('yyzStripeWebhookEvents/' + event.id), ref = db.doc('rentals/' + id);
    return db.runTransaction(async tx => {
      const prior = await tx.get(receipt), saved = await tx.get(ref);
      if (prior.exists) return {accepted: true, duplicate: true};
      if (!inScope(saved.data(), id)) return {accepted: false};
      tx.set(receipt, {paymentIntentId: id, type: event.type, receivedAt: stamp()});
      tx.set(db.doc('yyzStripeQueue/' + id), {dueAt: stamp(), generation: event.id});
      return {accepted: true};
    });
  }
  async function proofs(requests) {
    if (!Array.isArray(requests) || requests.length < 1 || requests.length > 50 ||
        requests.some(r => !validId(r.rentalId) || !STATIONS.has(r.stationId))) throw Error('invalid-proof-request');
    const snapshots = await db.getAll(...requests.map(r => db.doc('rentals/' + r.rentalId)));
    return snapshots.map((snap, i) => {
      const r = snap.data();
      return r?.rentalStationid === requests[i].stationId ? proofFor(r, requests[i].rentalId) : null;
    });
  }
  async function reconcile(id, {mutate = true} = {}) {
    const cfg = await config();
    if (!cfg?.enabled) return {state: 'disabled'};
    const ref = db.doc('rentals/' + id), queue = db.doc('yyzStripeQueue/' + id);
    let rental = (await ref.get()).data();
    if (!inScope(rental, id)) { await queue.delete(); return {state: 'out_of_scope'}; }
    const leaseRef = db.doc('yyzStripeLeases/' + id), lease = crypto.randomUUID();
    const claimed = await db.runTransaction(async tx => {
      const prior = (await tx.get(leaseRef)).data();
      if (ms(prior?.until) > now()) return false;
      tx.set(leaseRef, {lease, until: new Date(now() + 120000).toISOString()}); return true;
    });
    if (!claimed) return {state: 'busy'};
    try {
      const queueGeneration = (await queue.get()).data()?.generation;
      const stripe = await stripeClient();
      let pi = await stripe.paymentIntents.retrieve(id, {expand: ['latest_charge']});
      function verify(p) {
        if (p.id !== id || p.livemode !== true || p.currency !== 'cad' || p.amount !== 3500 ||
            p.capture_method !== 'manual' || !cents(p.amount_received) || !cents(p.amount_capturable) ||
            p.metadata?.stationid && p.metadata.stationid !== rental.rentalStationid ||
            p.metadata?.chargerent_station_id && p.metadata.chargerent_station_id !== rental.rentalStationid) throw Error('original-payment-mismatch');
      }
      verify(pi);
      const eligible = zeroReturn(rental);
      let issue = null;
      if (eligible && mutate) {
        const fresh = (await ref.get()).data();
        if (inputVersion(fresh) !== inputVersion(rental)) throw Error('rental-changed');
        if (pi.status === 'requires_capture') {
          await stripe.paymentIntents.cancel(id, {}, {idempotencyKey: 'yyz-return-release-v1-' + id});
        } else if (pi.status === 'succeeded' && pi.amount_received > (pi.latest_charge?.amount_refunded || 0)) {
          const approved = (cfg.approvedRefundIds || []).includes(id) || ms(rental.rentalTime) >= ms(cfg.enabledAt);
          if (!approved) issue = 'historical-capture-needs-approval';
          else {
            const requestId = 'yyz-return-v1-' + id;
            let prior;
            try { prior = await refunds.status({rentalId: id, requestId}, auth); }
            catch (error) { if (error.code !== 'not-found') throw error; }
            if (prior) await refunds.start({rentalId: id, requestId, amount: 'full'}, auth);
            else {
              const preview = await refunds.preview({rentalId: id}, auth);
              if (preview.pendingCents || preview.blocked) issue = 'refund-pending';
              else if (preview.remainingCents) await refunds.start({rentalId: id, requestId, amount: 'full', quoteVersion: preview.quoteVersion}, auth);
            }
          }
        }
        rental = (await ref.get()).data();
        pi = await stripe.paymentIntents.retrieve(id, {expand: ['latest_charge']}); verify(pi);
      }
      let refunded = 0, pendingRefund = 0;
      const charge = pi.latest_charge;
      if (pi.amount_received > 0) {
        if (!charge || charge.payment_intent !== id || charge.amount_captured !== pi.amount_received || charge.disputed) throw Error('charge-needs-review');
        let after;
        do {
          const page = await stripe.refunds.list({payment_intent: id, limit: 100, ...(after ? {starting_after: after} : {})});
          for (const r of page.data) {
            if (r.payment_intent !== id || r.charge !== charge.id || r.currency !== 'cad' || !cents(r.amount)) throw Error('refund-mismatch');
            if (r.status === 'succeeded') refunded += r.amount;
            if (['pending', 'requires_action'].includes(r.status)) pendingRefund += r.amount;
          }
          after = page.has_more ? page.data.at(-1)?.id : null;
          if (page.has_more && !after) throw Error('refund-pagination');
        } while (after);
        if (refunded + pendingRefund > pi.amount_received || (!pendingRefund && charge.amount_refunded !== refunded)) throw Error('refund-totals-mismatch');
      }
      const released = pi.status === 'canceled' && pi.amount_received === 0 ? pi.amount :
        pi.status === 'succeeded' ? Math.max(0, pi.amount - pi.amount_received) : 0;
      const net = pi.amount_received - refunded;
      const resolution = pi.status === 'canceled' ? 'released' : pi.status === 'succeeded' ?
        refunded === pi.amount_received ? 'refunded' : refunded ? 'partially_refunded' : 'captured' :
        pi.status === 'requires_capture' ? 'authorized' : 'pending';
      if (eligible && net > 0 && !issue) issue = pendingRefund ? 'refund-pending' : 'returned-capture-needs-reconciliation';
      const pending = Boolean(issue || pendingRefund || eligible && pi.status === 'requires_capture' || rental.status === 'purchased' && pi.status === 'requires_capture');
      const snapshot = {version: VERSION, accountId: ACCOUNT, mode: 'live', paymentIntentId: id, currency: 'cad',
        stripeStatus: pi.status, authorizedCents: pi.amount, capturedCents: pi.amount_received, refundedCents: refunded,
        pendingRefundCents: pendingRefund, releasedCents: released, netCents: net, resolution, observedAt: stamp(), issue};
      const patch = {stripeFinancials: snapshot, stripeAccountId: ACCOUNT, stripeMode: 'live',
        paymentResolution: resolution, paymentStatus: resolution, paymentUpdatedAt: stamp(),
        totalCaptured: pi.amount_received / 100, totalRefunded: refunded / 100, totalReleased: released / 100,
        totalCharged: net / 100, paymentSettlement: {source: VERSION, provider: 'STRIPE',
          status: pending ? 'pending' : pi.status === 'requires_capture' ? 'authorized' : 'completed',
          observedAt: stamp(), settledAt: pending || pi.status === 'requires_capture' ? null : stamp(),
          paymentIntentId: id, accountId: ACCOUNT, currency: 'cad', capturedCents: pi.amount_received,
          finalChargeCents: net, refundCents: refunded, releasedCents: released}};
      if (refunded > 0 || pendingRefund > 0) Object.assign(patch, {refundProvider: 'STRIPE',
        refundStatus: pendingRefund ? 'pending' : refunded === pi.amount_received ? 'refunded' : 'partially-refunded',
        refundAmount: refunded / 100, refundCompleted: refunded > 0});
      const verifiedPurchase = pi.status === 'succeeded' && net === 3500 &&
        (rental.status === 'purchased' || rental.status === 'rented' && now() > ms(rental.overdueTime));
      if (verifiedPurchase) Object.assign(patch, {
        ...(rental.status === 'rented' ? {status: 'purchased', purchasedAt: stamp(), purchaseTime: rental.overdueTime} : {}),
        purchaseCharge: {state: 'captured', source: VERSION, paymentIntentId: id, amountCents: net, currency: 'cad'},
        returnedAfterPurchaseCutoff: Boolean(rental.returnTime && ms(rental.returnTime) > ms(rental.overdueTime))});
      await db.runTransaction(async tx => {
        const current = (await tx.get(ref)).data();
        const queued = (await tx.get(queue)).data();
        if (inputVersion(current) !== inputVersion(rental)) throw Error('rental-changed');
        tx.update(ref, patch);
        if (queued?.generation !== queueGeneration) return;
        if (pending) tx.set(queue, {dueAt: new Date(now() + 60000).toISOString(), issue,
          generation: queueGeneration || crypto.randomUUID()});
        else tx.delete(queue);
      });
      return {state: pending ? 'pending' : 'completed', resolution, netCents: net, issue};
    } catch (error) {
      await queue.set({dueAt: new Date(now() + 60000).toISOString(), error: String(error.code || error.message).slice(0, 100)}, {merge: true});
      throw error;
    } finally {
      await db.runTransaction(async tx => {
        if ((await tx.get(leaseRef)).data()?.lease === lease) tx.delete(leaseRef);
      });
    }
  }
  async function tick() {
    // Catch an external overdue capture even if the kiosk never wrote a
    // corresponding lifecycle transition. Closed, verified rows are not polled.
    for (const station of STATIONS) {
      const recent = await db.collection('rentals').where('rentalStationid', '==', station)
          .orderBy('rentalTime', 'desc').limit(25).get();
      for (const row of recent.docs) {
        const r = row.data();
        if (r.status === 'rented' || r.status === 'purchased' &&
            (r.stripeFinancials?.version !== VERSION || r.paymentResolution === 'authorized')) await enqueue(row.id);
      }
    }
    const due = await db.collection('yyzStripeQueue').where('dueAt', '<=', stamp()).limit(50).get();
    let failed = 0;
    for (const doc of due.docs) { try { await reconcile(doc.id); } catch { failed++; } }
    return {processed: due.size, failed};
  }
  return {enqueue, receiveStripeEvent, proofs, reconcile, tick};
}
module.exports = {STATIONS, ACCOUNT, VERSION, inScope, zeroReturn, proofFor, inputVersion,
  bridgeSignature, validSignature, stripeEventPaymentId, shouldEnqueue, createYyzSettlement};
