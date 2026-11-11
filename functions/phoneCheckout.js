/* eslint-env node */
const crypto = require('node:crypto');
const {KioskTerminalError} = require('./kioskTerminal');
const {millis} = require('./ctf7Rental');
const fail = (status, code, message) => { throw new KioskTerminalError(status, code, message); };
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const identity = value => {
  if (!/^[A-Za-z0-9_-]{8,120}$/.test(value || '')) fail(400, 'phone-session', 'Invalid verification session.');
  return value;
};
function normalizeGuestPhone(value) {
  const phone = String(value || '').replace(/[\s().-]/g, '');
  if (!/^\+[1-9]\d{7,14}$/.test(phone)) fail(400, 'phone-number', 'Enter your phone number with its country code, such as +1.');
  return phone;
}
function phoneCheckoutPolicy(pricing = {}) {
  const minutes = Number(pricing.phoneReminderMinutes ?? 120);
  if (pricing.phoneCheckout === true && (!Number.isInteger(minutes) || minutes < 15 || minutes > 10080))
    fail(400, 'phone-reminder', 'Choose a reminder delay between 15 minutes and 7 days.');
  return {phoneVerificationRequired: pricing.phoneCheckout === true,
    phoneReminderMinutes: minutes, phoneRemindersEnabled: pricing.phoneRemindersEnabled !== false};
}
function clientMessagingId(value) {
  const clientId = String(value || '').trim().toUpperCase();
  if (!/^[A-Z0-9_-]{1,100}$/.test(clientId)) fail(400, 'client', 'Choose a valid client.');
  return clientId;
}
async function readClientMessagingPolicy(db, clientId) {
  const stored = clientId ? (await db.collection('clientRentalMessaging').doc(clientMessagingId(clientId)).get()).data() : null;
  const policy = phoneCheckoutPolicy({phoneCheckout: true, ...stored});
  return {phoneReminderMinutes: policy.phoneReminderMinutes, phoneRemindersEnabled: policy.phoneRemindersEnabled};
}
async function saveClientMessagingPolicy(db, input, now = Date.now) {
  const clientId = clientMessagingId(input.clientId);
  const value = phoneCheckoutPolicy({phoneCheckout: true, phoneReminderMinutes: input.phoneReminderMinutes, phoneRemindersEnabled: input.phoneRemindersEnabled});
  const policy = {phoneReminderMinutes: value.phoneReminderMinutes, phoneRemindersEnabled: value.phoneRemindersEnabled};
  await db.runTransaction(async tx => tx.set(db.collection('clientRentalMessaging').doc(clientId), {...policy, updatedAt: new Date(now()).toISOString()}));
  return {clientId, ...policy};
}

/** Private, installation-bound verification. No code or phone number enters a receipt or activity log. */
function createPhoneCheckout({db, verify, now = Date.now}) {
  const sessions = db.collection('phoneCheckoutSessions');
  const rates = db.collection('phoneCheckoutRateLimits');
  // Global across installations and clients. Never expire an unresolved dispense:
  // the device can upload its confirmed rental after the authorization expires.
  const borrows = db.collection('phoneCheckoutBorrows');
  const borrowRef = phone => borrows.doc(hash(normalizeGuestPhone(phone)));
  const owns = (borrow, sessionId, installationId, transactionId) => borrow &&
    borrow.sessionId === sessionId && borrow.installationId === installationId && borrow.transactionId === transactionId;
  const held = borrow => borrow && borrow.state !== 'released';
  const unavailable = () => fail(409, 'phone-outstanding', 'This number already has a charger checked out or a release awaiting confirmation. Return the charger or ask a staff member before renting another.');
  const noDispense = event => event.type === 'failed' && (event.physicallyVerified === true && !!event.resolvesEventId ||
    Array.isArray(event.attempts) && event.attempts.length > 0 && event.attempts.every(a => a.status === 'failed' && /^[A-Za-z0-9_-]{8,120}$/.test(a.requestId || '')));
  const enabled = kiosk => {
    if (kiosk.pricing?.phoneCheckout !== true || kiosk.disabled === true || kiosk.enabled === false || kiosk.active === false)
      fail(409, 'phone-disabled', 'Phone checkout is not enabled at this station.');
  };
  const bound = (session, installation) => {
    if (!session || session.installationId !== installation.id || session.stationId !== installation.stationId)
      fail(404, 'phone-session', 'This verification session is unavailable.');
  };
  async function send(installation, kiosk, input) {
    enabled(kiosk);
    if (input.smsConsent !== true) fail(400, 'sms-consent', 'Accept rental verification, reminder and return texts to continue.');
    const phone = normalizeGuestPhone(input.phone);
    const requestId = identity(input.requestId), pricingVersion = identity(input.pricingVersion);
    const snapshot = (await db.collection('localStationPricing').doc(pricingVersion).get()).data();
    if (snapshot?.installationId !== installation.id || snapshot.pricing?.phoneVerificationRequired !== true)
      fail(409, 'pricing', 'Refresh the phone checkout offer.');
    const ref = sessions.doc(hash(`${installation.id}:${requestId}`));
    const phoneRate = rates.doc(hash(`phone:${phone}`)), stationRate = rates.doc(hash(`station:${installation.id}`));
    const lease = crypto.randomUUID();
    await db.runTransaction(async tx => {
      const previous = (await tx.get(ref)).data();
      const limits = await Promise.all([phoneRate, stationRate].map(r => tx.get(r)));
      if (previous && (previous.phone !== phone || previous.pricingVersion !== pricingVersion))
        fail(409, 'phone-session', 'Start a new verification when changing the phone number or offer.');
      if (previous?.authorizedTransactionId || previous?.approvedAt) fail(409, 'phone-verified', 'This phone is already verified.');
      if (previous && now() - previous.lastSendAt < 60000) fail(429, 'phone-rate', 'Wait 60 seconds before requesting another code.');
      limits.forEach((s, index) => {
        const rate = s.data(), current = rate && now() - rate.windowAt < 600000 ? rate : {windowAt: now(), count: 0};
        if (current.count >= (index === 0 ? 5 : 120)) fail(429, 'phone-rate', 'Too many codes requested. Please try again later.');
      });
      limits.forEach((s, index) => {
        const rate = s.data(), current = rate && now() - rate.windowAt < 600000 ? rate : {windowAt: now(), count: 0};
        tx.set(index === 0 ? phoneRate : stationRate, {...current, count: current.count + 1, expiresAt: new Date(now() + 86400000)});
      });
      tx.set(ref, {installationId: installation.id, stationId: installation.stationId, pricingVersion, phone,
        smsConsent: true, consentVersion: 'rental-sms-v1', consentAt: previous?.consentAt || new Date(now()).toISOString(),
        lastSendAt: now(), expiresAt: new Date(now() + 600000), attempts: previous?.attempts || 0, state: 'sending', lease});
    });
    let result;
    try { result = await verify.send(phone); }
    catch (_) { fail(503, 'phone-send', 'The code could not be sent. Wait a minute and try again.'); }
    if (!/^VE[0-9a-f]{32}$/i.test(result?.sid || '')) fail(503, 'phone-send', 'The code could not be sent. Try again later.');
    await db.runTransaction(async tx => {
      const current = (await tx.get(ref)).data();
      if (current.lease !== lease) fail(409, 'phone-session', 'A newer verification request is in progress.');
      tx.set(ref, {...current, verificationSid: result.sid, state: 'pending'});
    });
    return {sessionId: ref.id, maskedPhone: `•••• ${phone.slice(-4)}`, resendAfterSeconds: 60, expiresInSeconds: 600};
  }
  async function check(installation, kiosk, input) {
    enabled(kiosk);
    if (!/^\d{4,10}$/.test(input.code || '')) fail(400, 'phone-code', 'Enter the code from your text message.');
    const ref = sessions.doc(identity(input.sessionId)), lease = crypto.randomUUID();
    const session = await db.runTransaction(async tx => {
      const current = (await tx.get(ref)).data(); bound(current, installation);
      if (millis(current.expiresAt) <= now()) fail(410, 'phone-expired', 'This code expired. Request a new code.');
      if (current.approvedAt) return current;
      if (current.attempts >= 5) fail(429, 'phone-attempts', 'Too many incorrect codes. Start again later.');
      if (current.state === 'checking' && now() - current.checkStartedAt < 30000)
        fail(409, 'phone-checking', 'Your code is being checked. Please wait.');
      if (!current.verificationSid) fail(409, 'phone-session', 'Request a code first.');
      tx.set(ref, {...current, attempts: current.attempts + 1, state: 'checking', checkStartedAt: now(), checkLease: lease});
      return current;
    });
    if (session.approvedAt) return {verified: true, sessionId: ref.id};
    let result;
    try { result = await verify.check(session.verificationSid, input.code); }
    catch (_) { fail(400, 'phone-code', 'The code was not verified. Check the code or request another.'); }
    const approved = result?.status === 'approved';
    await db.runTransaction(async tx => {
      const current = (await tx.get(ref)).data(); bound(current, installation);
      if (current.checkLease !== lease || current.verificationSid !== session.verificationSid || millis(current.expiresAt) <= now())
        fail(409, 'phone-session', 'This verification changed. Please start again.');
      tx.set(ref, {...current, state: approved ? 'approved' : 'pending', ...(approved ? {approvedAt: now()} : {})});
    });
    if (!approved) fail(400, 'phone-code', 'That code is incorrect. Please try again.');
    return {verified: true, sessionId: ref.id};
  }
  async function authorize(installation, kiosk, input) {
    enabled(kiosk);
    const transactionId = identity(input.transactionId), ref = sessions.doc(identity(input.sessionId));
    return db.runTransaction(async tx => {
      const session = (await tx.get(ref)).data(); bound(session, installation);
      if (!session.approvedAt || session.pricingVersion !== input.pricingVersion || millis(session.expiresAt) <= now())
        fail(403, 'phone-unverified', 'Verify your phone again before renting.');
      if (session.authorizedTransactionId && session.authorizedTransactionId !== transactionId)
        fail(409, 'phone-used', 'This verification already belongs to another rental.');
      if (session.checkoutState && session.checkoutState !== 'reserved')
        fail(409, 'phone-used', 'This verification already belongs to another rental.');
      const outcome = (await tx.get(db.collection('localStationTransactions').doc(hash(JSON.stringify({installationId: installation.id, transactionId}))))).data();
      if (outcome) fail(409, 'phone-used', 'This verification already belongs to another rental.');
      const claimRef = borrowRef(session.phone), claim = (await tx.get(claimRef)).data();
      if (held(claim) && !owns(claim, ref.id, installation.id, transactionId)) unavailable();
      // Adopt pre-policy sessions conservatively on the first claim for a number.
      // Query and outcome reads share this transaction with the unique phone claim.
      if (!claim) {
        const history = (await tx.get(sessions.where('phone', '==', session.phone))).docs;
        for (const doc of history) {
          const older = doc.data();
          if (!older.authorizedTransactionId || doc.id === ref.id || ['returned', 'failed', 'cancelled'].includes(older.checkoutState)) continue;
          const txnId = hash(JSON.stringify({installationId: older.installationId, transactionId: older.authorizedTransactionId}));
          const txn = (await tx.get(db.collection('localStationTransactions').doc(txnId))).data();
          const rental = txn?.rentalId ? (await tx.get(db.collection('rentals').doc(txn.rentalId))).data() : null;
          if (rental?.returnTime) continue;
          const eventId = txn?.eventId && hash(JSON.stringify({installationId: older.installationId, eventId: txn.eventId}));
          const event = eventId ? (await tx.get(db.collection('localStationEvents').doc(eventId))).data()?.event : null;
          if (event && noDispense(event)) continue;
          unavailable();
        }
      }
      const authorizedAt = session.authorizedAt || now();
      if (now() - authorizedAt >= 120000) fail(410, 'phone-expired', 'Rental authorization expired. Please start again.');
      tx.set(ref, {...session, authorizedTransactionId: transactionId, authorizedAt, checkoutState: session.checkoutState || 'reserved'});
      if (!held(claim)) tx.set(claimRef, {sessionId: ref.id, installationId: installation.id, stationId: installation.stationId,
        transactionId, state: 'reserved', reservedAt: new Date(now()).toISOString()});
      return {authorized: true, sessionId: ref.id, transactionId, expiresAtMillis: authorizedAt + 120000};
    });
  }
  // Only the authenticated device may abandon a reservation it never journaled.
  // Unknown/attempted dispatches use the durable failed/uncertain event path.
  async function cancel(installation, kiosk, input) {
    enabled(kiosk);
    const transactionId = identity(input.transactionId), ref = sessions.doc(identity(input.sessionId));
    return db.runTransaction(async tx => {
      const session = (await tx.get(ref)).data(); bound(session, installation);
      const claimRef = borrowRef(session.phone), claim = (await tx.get(claimRef)).data();
      const txn = (await tx.get(db.collection('localStationTransactions').doc(hash(JSON.stringify({installationId: installation.id, transactionId}))))).data();
      if (session.authorizedTransactionId !== transactionId || txn || !owns(claim, ref.id, installation.id, transactionId) ||
        !['reserved', 'released'].includes(claim.state) || !['reserved', 'cancelled'].includes(session.checkoutState))
        fail(409, 'phone-release-pending', 'The charger release must be resolved before this number can be used again.');
      tx.set(ref, {...session, checkoutState: 'cancelled'});
      tx.set(claimRef, {...claim, state: 'released', releasedAt: new Date(now()).toISOString(), releaseReason: 'reservation_not_created'});
      return {cancelled: true};
    });
  }
  // Prepare reads before the caller writes the rental/event in the same transaction.
  async function prepareOutcome(tx, installation, event, contact, rentalId) {
    if (!contact) return () => {};
    const ref = sessions.doc(contact.phoneVerificationId), session = (await tx.get(ref)).data(); bound(session, installation);
    const claimRef = borrowRef(session.phone), claim = (await tx.get(claimRef)).data();
    if (!owns(claim, ref.id, installation.id, event.transactionId) || !held(claim)) unavailable();
    const released = noDispense(event), state = released ? 'failed' : event.type === 'rental' ? 'active' : 'uncertain';
    return () => {
      tx.set(ref, {...session, checkoutState: state});
      tx.set(claimRef, {...claim, state: released ? 'released' : state, ...(rentalId ? {rentalId} : {}),
        ...(released ? {releasedAt: new Date(now()).toISOString(), releaseReason: 'confirmed_no_dispense'} : {})});
    };
  }
  async function prepareReturn(tx, rentalId, rental, returnedAt, source = 'physical_return') {
    if (!rental.phoneVerificationId) return () => {};
    const ref = sessions.doc(rental.phoneVerificationId), session = (await tx.get(ref)).data();
    if (!session || session.authorizedTransactionId !== rental.localTransactionId || session.installationId !== rental.installationId) return () => {};
    const claimRef = borrowRef(session.phone), claim = (await tx.get(claimRef)).data();
    if (owns(claim, ref.id, rental.installationId, rental.localTransactionId) && claim.rentalId && claim.rentalId !== rentalId) return () => {};
    return () => {
      tx.set(ref, {...session, checkoutState: 'returned'});
      // A duplicate/late return must never unlock a newer rental for this number.
      if (owns(claim, ref.id, rental.installationId, rental.localTransactionId) && (!claim.rentalId || claim.rentalId === rentalId))
        tx.set(claimRef, {...claim, state: 'released', releasedAt: returnedAt, releaseReason: source});
    };
  }
  async function rentalContact(installation, event, pricing) {
    if (!pricing?.phoneVerificationRequired) return null;
    if (!event.phoneVerificationId && event.type !== 'rental') return null;
    const session = (await sessions.doc(identity(event.phoneVerificationId)).get()).data(); bound(session, installation);
    const at = millis(event.occurredAt);
    // The backend validates the exact pending event/transaction before committing
    // an inspection resolution. Staff may resolve an ambiguous vend days later.
    const inspection = event.physicallyVerified === true && !!event.resolvesEventId;
    if (!session.approvedAt || session.authorizedTransactionId !== event.transactionId || session.pricingVersion !== event.pricingVersion ||
      at < session.authorizedAt - 120000 || !inspection && at > session.authorizedAt + 900000)
      fail(403, 'phone-unverified', 'A verified phone authorization for this rental is required.');
    return {phone: session.phone, phoneVerificationId: event.phoneVerificationId, smsConsent: true,
      consentVersion: session.consentVersion, consentAt: session.consentAt, maskedPhone: `•••• ${session.phone.slice(-4)}`};
  }
  return {send, check, authorize, cancel, rentalContact, prepareOutcome, prepareReturn};
}

/** Durable single-send jobs. Ambiguous provider failures are held for review to avoid duplicate texts. */
function createRentalSms({db, sendMessage, fetchMessage, receiptService, allowRental = () => true, now = Date.now}) {
  const jobs = db.collection('phoneCheckoutMessages');
  const finished = () => new Date('9999-01-01T00:00:00.000Z');
  function schedule(tx, rentalId, rental, contact, pricing) {
    if (!contact || pricing.phoneRemindersEnabled === false) return;
    tx.create(jobs.doc(hash(`${rentalId}:reminder`)), {rentalId, kind: 'reminder', phone: contact.phone,
      state: 'pending', dueAt: new Date(millis(rental.rentalTime) + pricing.phoneReminderMinutes * 60000)});
  }
  function returned(tx, rentalId, rental, phone) {
    if (!phone) return;
    tx.set(jobs.doc(hash(`${rentalId}:returned`)), {rentalId, kind: 'returned', phone, state: 'pending', dueAt: new Date(now())});
  }
  async function requestReminder(rentalId, requestId) {
    identity(requestId);
    if (typeof rentalId !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(rentalId)) fail(400, 'rental', 'Choose a rental.');
    const rentalRef = db.collection('rentals').doc(rentalId), jobRef = jobs.doc(hash(`${rentalId}:manual:${requestId}`));
    return db.runTransaction(async tx => {
      const rental = (await tx.get(rentalRef)).data(), previous = (await tx.get(jobRef)).data();
      if (previous) return {queued: true, state: previous.state};
      if (!rental?.phoneVerificationId || rental.returnTime || rental.status !== 'rented')
        fail(409, 'rental-returned', 'Only an outstanding phone-verified rental can receive a reminder.');
      const contact = (await tx.get(db.collection('phoneCheckoutSessions').doc(rental.phoneVerificationId))).data();
      if (!contact?.smsConsent || contact.authorizedTransactionId !== rental.localTransactionId)
        fail(409, 'sms-consent', 'This rental has no verified text contact.');
      if (rental.smsLastReminderRequestedAt && now() - millis(rental.smsLastReminderRequestedAt) < 3600000)
        fail(429, 'reminder-rate', 'A reminder was already requested within the past hour.');
      tx.create(jobRef, {rentalId, kind: 'reminder', source: 'manual', phone: contact.phone, state: 'pending', dueAt: new Date(now())});
      tx.set(rentalRef, {...rental, smsManualReminderAt: new Date(now()).toISOString(), smsLastReminderRequestedAt: new Date(now()).toISOString(),
        smsReminder: {state: 'pending'}});
      return {queued: true, state: 'pending'};
    });
  }
  async function tick() {
    if (!sendMessage) return {processed: 0};
    const due = (await jobs.where('dueAt', '<=', new Date(now())).limit(100).get()).docs;
    let processed = 0;
    for (const doc of due) {
      const lease = crypto.randomUUID();
      const job = await db.runTransaction(async tx => {
        const current = (await tx.get(doc.ref)).data();
        if (!current || !['pending', 'accepted', 'sending'].includes(current.state) || millis(current.dueAt) > now()) return null;
        const rental = (await tx.get(db.collection('rentals').doc(current.rentalId))).data();
        if (rental && !allowRental(rental)) return null;
        if (current.state === 'sending') {
          tx.set(doc.ref, {...current, state: 'needs_review', dueAt: finished()});
          if (rental) tx.set(db.collection('rentals').doc(current.rentalId), {...rental,
            [current.kind === 'returned' ? 'smsReturn' : 'smsReminder']: {state: 'needs_review', updatedAt: new Date(now()).toISOString()}});
          return null;
        }
        if (!rental || !current.messageSid && (current.kind === 'reminder' && (rental.returnTime || rental.status !== 'rented' || current.source !== 'manual' && rental.smsManualReminderAt) || current.kind === 'returned' && !rental.returnTime)) {
          tx.set(doc.ref, {...current, state: 'cancelled', dueAt: finished()}); return null;
        }
        tx.set(doc.ref, {...current, state: 'sending', lease, dueAt: new Date(now() + 120000)});
        if (!current.messageSid && current.kind === 'reminder') tx.set(db.collection('rentals').doc(current.rentalId),
          {...rental, smsLastReminderRequestedAt: new Date(now()).toISOString()});
        return {...current, rental};
      });
      if (!job) continue;
      try {
        let result;
        if (job.messageSid) {
          result = fetchMessage ? await fetchMessage(job.messageSid) : {sid: job.messageSid, status: 'accepted'};
        } else {
          const ref = job.rental.customerReference || job.rental.localTransactionId?.slice(-10).toUpperCase() || job.rentalId;
          const receipt = receiptService?.link({rentalId: job.rentalId, rental: job.rental});
          if (!receipt?.receiptUrl) throw new Error('receipt-unavailable');
          const body = job.kind === 'returned' ? `Chargerent: Your charger was returned. Thank you! Receipt: ${receipt.receiptUrl} Reply STOP to opt out.` :
            `Chargerent: Please return your charger to an available station slot. Rental ${ref}. Details: ${receipt.receiptUrl} Reply STOP to opt out.`;
          // Re-read immediately before dispatch: a processed return suppresses a due reminder.
          const latest = (await db.collection('rentals').doc(job.rentalId).get()).data();
          if (job.kind === 'reminder' && (latest?.returnTime || latest?.status !== 'rented')) {
            await finish(doc.ref, lease, {state: 'cancelled', dueAt: finished()}); continue;
          }
          result = await sendMessage({to: job.phone, body});
        }
        if (!result?.sid) throw new Error('missing-message-id');
        const final = ['delivered', 'undelivered', 'failed', 'canceled'].includes(result.status);
        const attempts = (job.statusChecks || 0) + 1;
        await finish(doc.ref, lease, {state: final ? result.status : attempts >= 60 ? 'delivery_unknown' : 'accepted',
          messageSid: result.sid, providerStatus: result.status || 'accepted', statusChecks: attempts,
          dueAt: final || attempts >= 60 ? finished() : new Date(now() + 60000), updatedAt: new Date(now()).toISOString()});
        processed++;
      } catch (error) {
        const definite = Number(error.status) >= 400 && Number(error.status) < 500 && Number(error.status) !== 408;
        await finish(doc.ref, lease, {state: job.messageSid ? 'accepted' : Number(error.code) === 21610 ? 'opted_out' : definite ? 'failed' : 'needs_review',
          dueAt: job.messageSid ? new Date(now() + 300000) : finished(), errorCode: String(error.code || 'provider-unavailable').slice(0, 60)});
      }
    }
    return {processed};
  }
  async function finish(ref, lease, update) {
    await db.runTransaction(async tx => {
      const current = (await tx.get(ref)).data();
      if (current?.lease !== lease) return;
      const rentalRef = db.collection('rentals').doc(current.rentalId), rental = (await tx.get(rentalRef)).data();
      tx.set(ref, {...current, ...update});
      if (rental) tx.set(rentalRef, {...rental, [current.kind === 'returned' ? 'smsReturn' : 'smsReminder']:
        {state: update.state, updatedAt: new Date(now()).toISOString(), ...(update.errorCode ? {errorCode: update.errorCode} : {})}});
    });
  }
  return {schedule, returned, tick, requestReminder};
}
module.exports = {normalizeGuestPhone, phoneCheckoutPolicy, clientMessagingId, readClientMessagingPolicy, saveClientMessagingPolicy, createPhoneCheckout, createRentalSms};
