// US deployment of the proven mobile rental state machine. ChargeDrops runtime and collections remain separate.
const {isSupportBillingClose, isManuallyClosedRental, physicalReturnTime} = require('./supportRentalClose');
/* eslint-env node */
'use strict';
const crypto = require('node:crypto');
const {resolveKioskOffer, reservationId, tokenHash} = require('./kioskTerminal');
const {returnCharge} = require('./ctf7Rental');
const {moduleBindings} = require('./mobileBesiterGateway');
const {TERMS_VERSION,pricingDetails,publicStationInfo,paymentTerms} = require('./usQrRentalInfo');
const {createCustomerReferenceRegistry}=require('./customerReferenceRegistry');
const {receiptEmail}=require('./usQrReceiptDelivery');
const OWNER = 'mobile_checkout_v1';
const ms = value => value?.toMillis?.() ?? (value instanceof Date ? +value : Date.parse(value || ''));
const fail = (status, code, message) => { throw Object.assign(new Error(message), {status, code}); };
const idValid = value => /^[a-f0-9-]{36}$/.test(value || '');
const tokenValid = value => /^[A-Za-z0-9_-]{43}$/.test(value || '');
const sameHash = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const money = (amount, currency) => new Intl.NumberFormat('en-US', {style: 'currency', currency}).format(amount / 100);
const duration = minutes => minutes % 1440 === 0 ? `${minutes / 1440} ${minutes === 1440 ? 'day' : 'days'}` : minutes % 60 === 0 ? `${minutes / 60} ${minutes === 60 ? 'hour' : 'hours'}` : `${minutes} minutes`;
// Firestore query, watch and transaction reads can return the same map in
// different field orders. Compare values while preserving ordered tier arrays.
const offerJson = value => JSON.stringify(value, (key, item) => item && typeof item === 'object' && !Array.isArray(item) ?
  Object.fromEntries(Object.keys(item).sort().map(name => [name, item[name]])) : item);

function mobileOffer(kiosk, profile) {
  const source = resolveKioskOffer({stationId: kiosk.stationid, stripeMode: profile.mode,
    stripeAccountCountry: profile.country}, kiosk);
  const p = source.pricingSnapshot, tax = Number(p.taxrate || 0);
  const gross = amount => Math.round(Number(amount) * (1 + tax / 100) * 100);
  // Validate the exact immutable tier table used by current dashboard billing.
  returnCharge(p, 1);
  if ((p.rate || []).some(t => Number(t.price) > Number(p.buyprice))) fail(503, 'pricing', 'The station rental rates need review.');
  const configuredHold = source.gatewayOption === 'FULLPRICE' && kiosk.mobileCheckout?.authorizationSource === 'dashboard_authamount';
  const amountCents = gross(source.gatewayOption === 'FULLPRICE' && !configuredHold ? p.buyprice : p.authamount);
  if (amountCents < 50 || amountCents > 100000) fail(503, 'pricing', 'The station payment amount needs review.');
  if (configuredHold && amountCents > gross(p.buyprice)) fail(503, 'pricing', 'The station authorization exceeds its rental cap.');
  const pricingLines = p.rate.map(t => Number(t.time) > 0 ? `${money(gross(t.price), source.currency)} within ${duration(Number(t.time))}` : `${money(gross(t.price), source.currency)} starting rate`);
  const lastTier = Number(p.rate[p.rate.length - 1].time);
  if (lastTier < Number(p.overdue) * 1440) pricingLines.push(`${money(gross(p.buyprice), source.currency)} after ${duration(lastTier)}`);
  pricingLines.push(`${money(gross(p.buyprice), source.currency)} if not returned within ${duration(Number(p.overdue) * 1440)}`);
  if (tax) pricingLines.push(`Prices include ${tax}% tax.`);
  return {...source, amountCents, pricingLines,
    paymentTerms: source.gatewayOption === 'FULLPRICE' ? [
      `A temporary authorization of ${money(amountCents, source.currency)} is placed on your card.`,
      'Your final rental charge is collected on return or at the displayed non-return deadline. Unused authorization is released.',
      'You authorize us to save this payment method and collect the disclosed final rental charge when due, including if the temporary authorization expires.',
    ] : [`An initial payment of ${money(amountCents, source.currency)} is collected.`,
      'You authorize the final rental amount under the displayed rates, including an additional charge to your saved payment method when due.']};
}

function createUsQrCheckout({db, gateway, getStripeClient, getConfig, sendSms = null, sendReturnEmail = null, receiptService = null,
  publicOrigin = 'https://charge.rent', getQrProfile, now = Date.now}) {
  const sessions = db.collection('usQrCheckouts'), contacts = db.collection('usQrCheckoutContacts');
  const rentals = db.collection('rentals'), locks = db.collection('kioskTerminalReservations');
  const interactions = db.collection('kioskTerminalInteractions');
  const referenceRegistry=createCustomerReferenceRegistry({db,now});
  const stamp = () => new Date(now()).toISOString();
  async function patch(id, change) {
    return db.runTransaction(async tx => {
      const ref = sessions.doc(id), current = (await tx.get(ref)).data();
      if (!current) fail(404, 'not-found', 'Rental not found.');
      tx.set(ref, {...current, ...change, updatedAt: stamp()}); return {...current, ...change};
    });
  }
  async function loadStation(stationId, {allowDisabled = false} = {}) {
    if (!/^US8\d{3}$/.test(stationId || '')) fail(404, 'station', 'This station link is not available. Check the QR code on your station.');
    const snapshot = await db.collection('kiosks').where('stationid', '==', stationId).limit(2).get();
    if (snapshot.size !== 1) fail(404, 'station', 'This station is not available yet. Please try another Chargerent station.');
    const kiosk = {...snapshot.docs[0].data(), provisionid: snapshot.docs[0].id};
    if (!allowDisabled && (kiosk.active !== true || kiosk.enabled === false || kiosk.disabled === true)) fail(409, 'disabled', 'Rentals are unavailable at this station.');
    return kiosk;
  }
  async function settings(kiosk, transaction = null) {
    const config = await getConfig(transaction), selected = config?.profiles?.[kiosk.pricing?.profile];
    const setup = kiosk.mobileCheckout;
    if (!Array.isArray(config?.stationIds) || !config.stationIds.includes(kiosk.stationid)) fail(503, 'commissioning', 'This US station is not enabled for QR checkout.');
    const {normalizeQrProfile, enabledQrPaymentMethods} = await import('./qrCheckoutProfile.mjs');
    const qrProfile = normalizeQrProfile(await getQrProfile(kiosk.stationid, transaction));
    if (!enabledQrPaymentMethods(qrProfile).length) fail(503, 'payment-methods-disabled', 'Online payment options are switched off for this station.');
    const checkoutPolicy = {paymentMethods: qrProfile.paymentMethods, customerForm: qrProfile.customerForm};
    // The first physical rental cannot prove dispensing/returns before it runs.
    // An explicit server-only owner approval admits that test without claiming
    // the unperformed verification checks succeeded. It is tied to both IDs.
    const approval = config?.physicalTestApprovals?.[kiosk.stationid];
    const approvedTest = approval?.mode === 'physical_test' && approval.stationId === kiosk.stationid &&
      approval.provisionId === kiosk.provisionid && typeof approval.authorizedBy === 'string' && approval.authorizedBy.length > 0 &&
      Number.isFinite(ms(approval.authorizedAt)) && ms(approval.authorizedAt) <= now() && !approval.revokedAt;
    const verified = setup?.protocolVerified === true && setup.returnPathVerified === true && setup.exclusiveControlVerified === true;
    if (config?.enabled !== true || setup?.enabled !== true || !(verified || approvedTest) || kiosk.hardware?.gateway !== 'STRIPE' ||
        kiosk.hardware?.checkoutExecution === 'local' || kiosk.hardware?.billingOwner === 'local_station_v1' ||
        !(kiosk.pricing?.webapp === true || kiosk.pricing?.checkoutMethods?.includes('qr')) ||
        !selected || !['test', 'live'].includes(selected.mode) || selected.country !== 'US' ||
        !/^acct_[A-Za-z0-9]+$/.test(selected.accountId || '')) fail(503, 'commissioning', 'This station is being prepared for mobile rentals. Please try another station.');
    moduleBindings(kiosk);
    const offer = mobileOffer(kiosk, selected);
    if (offer.currency !== 'usd' || offer.gatewayOption !== 'FULLPRICE') fail(503, 'pricing', 'US QR checkout requires a USD card authorization.');
    const profile = {name: kiosk.pricing.profile, ...selected};
    const offerVersion = tokenHash(offerJson({pricing: offer.pricingSnapshot, authorizationAmountCents: offer.amountCents, hardware: kiosk.hardware,
      bindings: setup.mqttModules, profile, checkoutPolicy, termsVersion: TERMS_VERSION, provisionId: kiosk.provisionid,
      owner: kiosk.info?.client || kiosk.info?.clientId || '', assignmentVersion: kiosk.clientAssignment?.version || 0,
      location: kiosk.info?.location || '', place: kiosk.info?.place || ''}));
    return {profile, offer, offerVersion, checkoutPolicy, qrProfile};
  }
  async function stripe(value) {
    const client = await getStripeClient(value.profile);
    const account = await client.accounts.retrieve();
    if (account.id !== value.profile.accountId || account.country !== value.profile.country) fail(503, 'account', 'The station payment account needs verification.');
    return client;
  }
  async function rateLimit(ip, kind, limit) {
    const ref = db.collection('usQrCheckoutLimits').doc(tokenHash(`${kind}:${ip}:${Math.floor(now() / 60000)}`));
    await db.runTransaction(async tx => {
      const previous = (await tx.get(ref)).data();
      if ((previous?.count || 0) >= limit) fail(429, 'rate-limit', 'Please wait a moment and try again.');
      tx.set(ref, {count: (previous?.count || 0) + 1, expiresAt: new Date(now() + 120000)});
    });
  }
  async function available(kiosk) {
    const live = await gateway.availability(kiosk);
    const candidates = [], moduleLocks = new Map();
    for (const candidate of live.candidates) {
      const legacy=await rentals.where('sn','==',Number(candidate.chargerId)).get();
      if(legacy.docs.some(d=>['rented','vend_pending'].includes(String(d.data().status).toLowerCase())&&!physicalReturnTime(d.data())&&!isManuallyClosedRental(d.data())))continue;
      if (!moduleLocks.has(candidate.moduleId)) moduleLocks.set(candidate.moduleId,
        (await db.collection('usQrCheckoutDispatchLocks').doc(tokenHash(`${kiosk.stationid}:${candidate.moduleId}`)).get()).exists);
      if (moduleLocks.get(candidate.moduleId)) continue;
      const lock = (await locks.doc(reservationId(kiosk.stationid, candidate.moduleId, candidate.chargerId)).get()).data();
      if (lock && ms(lock.expiresAt) > now()) continue;
      const loans = await rentals.where('chargerid', '==', candidate.chargerId).get();
      const outstanding = loans.docs.filter(doc => doc.data().billingOwner === OWNER && doc.data().vendState === 'dispensed' && !doc.data().returnTime);
      if (outstanding.length) {
        // Fresh presence after the rental's proven absence means a return was
        // missed. Close that loan before allowing another renter to take it.
        // Its exact return time is unknown, so hold settlement for review.
        if (outstanding.length === 1 && outstanding[0].data().mobileCheckoutCollection === 'usQrCheckouts') await db.runTransaction(async tx => {
          const ref = outstanding[0].ref, current = (await tx.get(ref)).data();
          const flowRef = current?.mobileCheckoutId ? sessions.doc(current.mobileCheckoutId) : null;
          const flow = flowRef ? (await tx.get(flowRef)).data() : null;
          if (current && !current.returnTime && current.vendState === 'dispensed') {
            tx.set(ref, {...current,
            status: 'returned', returnTime: stamp(), returnTimeEstimated: true, returnType: 'inventory-recovered',
            returnBillingPolicy: 'review_required', paymentSettlement: {...current.paymentSettlement, status: 'review_required'}, physicalReturnStatus: 'returned', returnStationid: kiosk.stationid,
            returnProvisionid: kiosk.provisionid, returnModuleid: candidate.moduleId, returnSlotid: candidate.slot});
            if (flow) tx.set(flowRef, {...flow, state: 'rented'});
          }
        });
        continue;
      }
      candidates.push(candidate);
    }
    return {...live, candidates, state: live.state === 'available' && !candidates.length ? 'busy' : live.state};
  }
  async function station(stationId, ip = 'unknown') {
    await rateLimit(ip, 'availability', 30);
    const kiosk = await loadStation(stationId), config = await settings(kiosk), live = await available(kiosk);
    const {offer} = config;
    return {...publicStationInfo(kiosk,offer),stationId, name:stationId, location:'',
      availability: live.state, availableCount: live.candidates.length, freeSlots: live.emptySlotCount || 0, offerVersion: config.offerVersion,
      pricingLines: offer.pricingLines, paymentTerms: offer.paymentTerms, amountCents: offer.amountCents,
      currency: offer.currency, authorizationOnly: offer.gatewayOption === 'FULLPRICE', pricing:pricingDetails(offer), checkoutPolicy:config.checkoutPolicy,
      // Public configuration lets Stripe render its fields without opening a
      // payment, recording consent, or reserving a charger on a QR scan.
      paymentSetup:{publishableKey:await browserKey(config.profile)}};
  }
  async function stationInfo(stationId,ip='unknown') {
    await rateLimit(ip,'information',40);
    const kiosk=await loadStation(stationId,{allowDisabled:true}),config=await getConfig();
    const profile=config?.profiles?.[kiosk.pricing?.profile];
    let offer=null;
    if(profile)try{offer=mobileOffer(kiosk,profile);}catch{/* Keep support available when pricing needs attention. */}
    return publicStationInfo(kiosk,offer);
  }
  async function release(flow) {
    if(!flow.candidate)return;
    await db.runTransaction(async tx => {
      const bankRef = locks.doc(reservationId(flow.stationId, flow.candidate.moduleId, flow.candidate.chargerId));
      const moduleRef = db.collection('usQrCheckoutDispatchLocks').doc(tokenHash(`${flow.stationId}:${flow.candidate.moduleId}`));
      const [bank, module] = await Promise.all([tx.get(bankRef), tx.get(moduleRef)]);
      if (bank.data()?.interactionId === flow.id) tx.delete(bankRef);
      if (module.data()?.checkoutId === flow.id) tx.delete(moduleRef);
    });
  }
  function validatePayment(flow, intent) {
    if (!intent?.id || intent.metadata?.chargerent_mobile_checkout !== flow.id || intent.metadata?.chargerent_station_id !== flow.stationId ||
        intent.currency !== flow.currency || intent.amount !== flow.amountCents || intent.livemode !== (flow.profile.mode === 'live') ||
        intent.capture_method !== (flow.gatewayOption === 'FULLPRICE' ? 'manual' : 'automatic')) fail(409, 'payment', 'Payment verification is pending.');
  }
  async function browserKey(profile) {
    const config = await getConfig();
    const key = config?.browserKeys?.[profile.accountId]?.[profile.mode];
    if (typeof key !== 'string' || !key.startsWith(profile.mode === 'live' ? 'pk_live_' : 'pk_test_'))
      fail(503, 'browser-key', 'Secure payment is being prepared. Please try again shortly.');
    return key;
  }
  async function createSession(flow) {
    const client = await stripe(flow);
    const result = await client.checkout.sessions.create(flow.checkoutParams, {idempotencyKey: `mobile-checkout-${flow.id}`});
    if (!result.id || (['embedded','elements'].includes(flow.checkoutUiMode) ? !result.client_secret : !/^https:\/\/checkout\.stripe\.com\//.test(result.url || ''))) throw new Error('checkout-unavailable');
    await db.runTransaction(async tx => {
      const ref = sessions.doc(flow.id), current = (await tx.get(ref)).data();
      if (current?.state !== 'creating' || current.dispatchedAt || current.cleanupState ||
          current.checkoutSessionId && current.checkoutSessionId !== result.id) return;
      tx.set(ref, {...current, state: 'checkout_open', checkoutSessionId: result.id, checkoutUrl: ['embedded','elements'].includes(flow.checkoutUiMode) ? null : result.url, updatedAt: stamp()});
    });
    return result;
  }
  async function start(input, ip = 'unknown') {
    const {stationId, requestId: id, requestToken: token} = input;
    if (!idValid(id) || !tokenValid(token)) fail(400, 'identity', 'Please reload the station page and try again.');
    if (input.presentation !== 'elements') fail(400, 'checkout-mode', 'Open secure payment from this station page.');
    const preparing=input.prepareOnly===true&&input.accepted!==true;
    if (!preparing&&input.accepted !== true) fail(400, 'terms', 'Please accept the displayed rental rates.');
    if(input.termsVersion!==TERMS_VERSION)fail(409,'terms-changed','Please reload and review the current rental terms.');
    const language=['en','fr','es'].includes(input.language)?input.language:'en';
    const phone = input.smsConsent === true ? String(input.phone || '').replace(/[\s().-]/g, '') : null;
    if (phone && !/^\+[1-9]\d{7,14}$/.test(phone) || input.smsConsent === true && !phone) fail(400, 'phone', 'Enter a mobile number with its country code, for example +1 555 123 4567.');
    const isElements=input.presentation==='elements';
    let email = null;
    if(isElements&&input.smsConsent===true)fail(400,'notification','Return confirmations are sent by email.');
    const previous = (await sessions.doc(id).get()).data();
    if (previous) {
      if (!sameHash(previous.tokenHash, tokenHash(token)) || previous.stationId !== stationId) fail(404, 'not-found', 'Rental not found.');
      return {...await status(id, token), token};
    }
    await rateLimit(ip, 'start', 8);
    const kiosk = await loadStation(stationId), config = await settings(kiosk);
    const {normalizeQrCustomerDetails} = await import('./qrCheckoutProfile.mjs');
    let details; try {details=preparing?null:normalizeQrCustomerDetails(config.qrProfile,input.customerDetails);} catch(error) {fail(400,'customer-details',error.message);}
    email = details?.email?.toLowerCase() || null;
    if (input.offerVersion !== config.offerVersion) fail(409, 'pricing-changed', 'The station rates changed. Refresh the page to review them.');
    // No Stripe Session exists until a live complete inventory and reservation succeed.
    const live = await available(kiosk);
    if (!live.candidates.length) fail(409, 'unavailable', 'No charged power bank is available right now. Please check again.');
    const checkoutUiMode = isElements ? 'elements' : input.presentation === 'embedded' ? 'embedded' : 'hosted';
    if (['embedded','elements'].includes(checkoutUiMode)) await browserKey(config.profile);
    const expiresAt = new Date(now() + 600000).toISOString();
    const returnUrl = `${publicOrigin}/r/${stationId}?rental=${id}&lang=${language}#${token}`;
    const {offer, profile} = config;
    const customerReference=await referenceRegistry.allocateOne({id:`mobile-checkout-${kiosk.provisionid}`,stationId},id);
    const flow = {id, customerReference, clientId:kiosk.info?.client || kiosk.info?.clientId || '', stationId, provisionId: kiosk.provisionid, state: 'creating', tokenHash: tokenHash(token),
      profile, checkoutPolicy:config.checkoutPolicy, checkoutUiMode, offerVersion: config.offerVersion, pricingSnapshot: offer.pricingSnapshot, pricingLines: offer.pricingLines,
      currency: offer.currency, amountCents: offer.amountCents, gatewayOption: offer.gatewayOption,
      pendingConsent:preparing,smsEnabled: Boolean(phone), emailEnabled:Boolean(email), language,termsVersion:TERMS_VERSION,termsAcceptedAt:preparing?null:stamp(), expiresAt, createdAt: stamp(), updatedAt: stamp(),
      checkoutParams: {usCustomerDetails:details, mode: 'payment',locale:language, payment_method_types: ['card'], customer_creation: 'always',
        ...(email?{customer_email:email}:{}), client_reference_id: id, metadata: {chargerent_mobile_checkout: id},
        payment_intent_data: {capture_method: offer.gatewayOption === 'FULLPRICE' ? 'manual' : 'automatic',
          setup_future_usage: 'off_session', description: `Chargerent ${stationId} rental - Ref ${customerReference}`,statement_descriptor_suffix:customerReference,
          metadata: {chargerent_mobile_checkout: id, chargerent_station_id: stationId,chargerent_customer_reference:customerReference}},
        line_items: [{quantity: 1, price_data: {currency: offer.currency, unit_amount: offer.amountCents,
          product_data: {name: `Chargerent ${stationId} ${offer.gatewayOption === 'FULLPRICE' ? 'rental authorization' : 'charger rental'}`}}}],
        ...(checkoutUiMode==='elements'?{}:{custom_text: {submit: {message: paymentTerms(offer,language).slice(checkoutUiMode === 'embedded' && offer.gatewayOption === 'FULLPRICE' ? 2 : 0).join(' ')}}}),
        expires_at: Math.floor(now() / 1000) + 1860, ...(checkoutUiMode === 'embedded' ?
          {ui_mode: 'embedded_page', return_url: returnUrl, redirect_on_completion: 'if_required'} : checkoutUiMode==='elements'?
          {ui_mode:'elements',return_url:returnUrl} : {success_url: returnUrl, cancel_url: returnUrl})}};
    await db.runTransaction(async tx => {
      const sessionRef = sessions.doc(id), prior = await tx.get(sessionRef);
      if(preparing){if(prior.exists)fail(409,'request-pending','This checkout is being prepared. Please try again.');flow.candidate=null;tx.create(sessionRef,flow);return;}
      const bankRefs = live.candidates.map(c => locks.doc(reservationId(stationId, c.moduleId, c.chargerId)));
      const bankLocks = await Promise.all(bankRefs.map(ref => tx.get(ref)));
      if (prior.exists) fail(409, 'request-pending', 'This checkout is being prepared. Please try again.');
      const index = bankLocks.findIndex(s => !s.exists || ms(s.data().expiresAt) <= now());
      if (index < 0) fail(409, 'busy', 'The available chargers were just reserved. Please check again.');
      flow.candidate = live.candidates[index];
      tx.create(sessionRef, flow);
      tx.set(bankRefs[index], {interactionId: id, installationId: `mobile-${id}`, stationId,
        moduleId: flow.candidate.moduleId, chargerSn: flow.candidate.chargerId, slot: flow.candidate.slot,
        expiresAt: new Date(expiresAt), updatedAt: new Date(now())});
      tx.create(interactions.doc(id), {id, customerReference,channel: 'mobile-qr', installationId: `mobile-${id}`, stationId,
        provisionId: kiosk.provisionid, moduleId: flow.candidate.moduleId, chargerSn: flow.candidate.chargerId,
        reservedSlot: flow.candidate.slot, billingOwner: OWNER, stripeMode: profile.mode, stripeAccountCountry: profile.country,
        stripeAccountId: profile.accountId, currency: offer.currency, amountCents: offer.amountCents,
        gatewayOption: offer.gatewayOption, pricingSnapshot: offer.pricingSnapshot,
        pricingAcceptedAt: stamp(),termsVersion:TERMS_VERSION,language, reservationExpiresAt: new Date(expiresAt), state: 'reserved', outcome: 'pending', createdAt: new Date(now())});
      if(details)tx.create(contacts.doc(id),{...details,email,receiptConsent:true,consentVersion:'mobile-email-return-v1',consentAt:stamp(),stationId});
      if (phone) tx.create(contacts.doc(id), {phone, consent: true, consentVersion: 'mobile-return-v1', consentAt: stamp(), stationId});
    });
    try { await createSession(flow); }
    catch { fail(503, 'checkout-pending', 'Secure payment is being prepared. Please try Continue again.'); }
    return {...await status(id, token), token};
  }
  async function read(id, token) {
    if (!idValid(id) || !tokenValid(token)) fail(404, 'not-found', 'Rental not found.');
    const flow = (await sessions.doc(id).get()).data();
    if (!flow || !sameHash(flow.tokenHash, tokenHash(token))) fail(404, 'not-found', 'Rental not found.');
    return flow;
  }
  async function cancelPayment(flow, intent) {
    validatePayment(flow, intent); const client = await stripe(flow);
    if (intent.status === 'succeeded') {
      const refund = await client.refunds.create({payment_intent: intent.id}, {idempotencyKey: `mobile-no-vend-${flow.id}`});
      if (refund.status !== 'succeeded') throw new Error('refund-pending');
      return 'refunded';
    } else if (intent.status !== 'canceled') await client.paymentIntents.cancel(intent.id, {}, {idempotencyKey: `mobile-no-vend-${flow.id}`});
    return 'canceled';
  }
  async function cleanup(flow, session, intent, dispatchFailureReason = null) {
    const admitted = await db.runTransaction(async tx => {
      const ref = sessions.doc(flow.id), current = (await tx.get(ref)).data();
      // This admission and the motor boundary are mutually exclusive transactions.
      if (!current || current.dispatchedAt || !['creating', 'checkout_open', 'dispatching'].includes(current.state)) return false;
      tx.set(ref, {...current, cleanupState: 'claimed', ...(dispatchFailureReason ? {dispatchFailureReason} : {}), updatedAt: stamp()}); return true;
    });
    if (!admitted) return;
    const client = await stripe(flow);
    if (session?.status === 'open') {
      await client.checkout.sessions.expire(session.id);
      session = await client.checkout.sessions.retrieve(session.id, {expand: ['payment_intent']});
      intent = session.payment_intent;
    }
    if (typeof intent === 'string') intent = await client.paymentIntents.retrieve(intent);
    const resolution = intent ? await cancelPayment(flow, intent) : 'not_created';
    await db.runTransaction(async tx => {
      const ref = sessions.doc(flow.id), interactionRef = interactions.doc(flow.id);
      const rentalRef = intent?.id ? rentals.doc(intent.id) : null;
      const [current, interaction, rental] = await Promise.all([tx.get(ref), tx.get(interactionRef), rentalRef ? tx.get(rentalRef) : null]);
      if (current.data()?.dispatchedAt) throw new Error('cleanup-admission-lost');
      tx.set(ref, {...current.data(), state: 'canceled', checkoutUrl: null, updatedAt: stamp(), message: 'Your reservation was canceled. Any payment authorization is being released.'});
      if (interaction.exists) tx.set(interactionRef, {...interaction.data(), state: 'canceled', outcome: 'canceled', paymentResolution: resolution});
      if (rental?.exists && rental.data().mobileCheckoutId === flow.id) tx.set(rentalRef, {...rental.data(), status: 'vend_failed', vendState: 'failed', paymentResolution: resolution});
    });
    await release(flow);
  }
  async function lease(id, operation) {
    const key = crypto.randomUUID();
    const flow = await db.runTransaction(async tx => {
      const ref = sessions.doc(id), current = (await tx.get(ref)).data();
      if (!current || ms(current.leaseUntil) > now()) return null;
      tx.set(ref, {...current, lease: key, leaseUntil: new Date(now() + 120000).toISOString()}); return current;
    });
    if (!flow) return;
    try { await operation(flow, key); }
    finally { await db.runTransaction(async tx => { const ref = sessions.doc(id), current = (await tx.get(ref)).data();
      if (current?.lease === key) tx.set(ref, {...current, lease: null, leaseUntil: null}); }); }
  }
  async function reconcile(id) {
    return lease(id, async (flow, leaseId) => {
      if (flow.state === 'cleanup_pending' && flow.confirmedVendFailure) {
        const client = await stripe(flow), intent = await client.paymentIntents.retrieve(flow.paymentIntentId);
        await finishFailed(flow, intent); return;
      }
      if (!['creating', 'checkout_open', 'dispatching'].includes(flow.state)) return;
      if (flow.dispatchedAt) { await patch(id, {state: 'verification_pending', message: 'We’re verifying whether your charger was released. Please do not start another rental.'}); return; }
      const client = await stripe(flow);
      if (!flow.checkoutSessionId) {
        if (now() - ms(flow.createdAt) >= 86400000) { await patch(id, {state: 'verification_pending'}); return; }
        await createSession(flow); flow = (await sessions.doc(id).get()).data();
      }
      const session = await client.checkout.sessions.retrieve(flow.checkoutSessionId, {expand: ['payment_intent']});
      if (session.client_reference_id !== id || session.metadata?.chargerent_mobile_checkout !== id || session.livemode !== (flow.profile.mode === 'live')) throw new Error('checkout-identity-mismatch');
      let intent = session.payment_intent;
      if (typeof intent === 'string') intent = await client.paymentIntents.retrieve(intent);
      if (intent) validatePayment(flow, intent);
      const accepted = intent?.status === (flow.gatewayOption === 'FULLPRICE' ? 'requires_capture' : 'succeeded');
      if (accepted && !flow.paymentConfirmedAt) flow = await patch(id, {paymentConfirmedAt: stamp()});
      if(flow.pendingConsent){
        flow=(await sessions.doc(id).get()).data();
        if(flow.pendingConsent){
          if(accepted||flow.cancelRequested||now()>=ms(flow.expiresAt)||session.status==='expired')await cleanup(flow,session,intent);
          return;
        }
      }
      if(accepted&&(!flow.candidate||!flow.termsAcceptedAt)){await cleanup(flow,session,intent);return;}
      if (flow.dispatchOwner && !flow.dispatchedAt) {await cleanup(flow, session, intent); return;}
      if (flow.cancelRequested || now() >= ms(flow.expiresAt) || session.status === 'expired') { await cleanup(flow, session, intent); return; }
      if (!accepted) return;
      intent = await client.paymentIntents.retrieve(intent.id, {expand: ['latest_charge']});
      validatePayment(flow, intent);
      const wallet = intent.latest_charge?.payment_method_details?.card?.wallet?.type;
      const allowed = wallet === 'apple_pay' ? flow.checkoutPolicy.paymentMethods.applePay : wallet === 'google_pay' ? flow.checkoutPolicy.paymentMethods.googlePay : !wallet && intent.latest_charge?.payment_method_details?.card && flow.checkoutPolicy.paymentMethods.card;
      if (!allowed) { await cleanup(flow, session, intent); return; }
      let kiosk,config;
      try{kiosk=await loadStation(flow.stationId);config=await settings(kiosk);}catch(error){if(['commissioning','payment-methods-disabled','pricing','disabled'].includes(error.code)){await cleanup(flow,session,intent);return;}throw error;}
      if (config.offerVersion !== flow.offerVersion || kiosk.provisionid !== flow.provisionId) { await cleanup(flow, session, intent); return; }
      const moduleRef = db.collection('usQrCheckoutDispatchLocks').doc(tokenHash(`${flow.stationId}:${flow.candidate.moduleId}`));
      const claimed = await db.runTransaction(async tx => {
        const [current, module, bank] = await Promise.all([tx.get(sessions.doc(id)), tx.get(moduleRef),
          tx.get(locks.doc(reservationId(flow.stationId, flow.candidate.moduleId, flow.candidate.chargerId)))]);
        if (current.data().lease !== leaseId || ms(current.data().leaseUntil) <= now() ||
            current.data().dispatchedAt || current.data().dispatchOwner || current.data().cleanupState || bank.data()?.interactionId !== id) return false;
        if (module.exists && module.data().checkoutId !== id) return false;
        tx.set(moduleRef, {checkoutId: id, stationId: flow.stationId, moduleId: flow.candidate.moduleId, claimedAt: stamp()});
        tx.set(sessions.doc(id), {...current.data(), state: 'dispatching', dispatchOwner: leaseId, paymentIntentId: intent.id}); return true;
      });
      if (!claimed) return;
      const rentalRef = rentals.doc(intent.id);
      await db.runTransaction(async tx => {
        const prior = await tx.get(rentalRef);
        if (prior.exists && prior.data().mobileCheckoutId !== id) throw new Error('rental-payment-reused');
        if (!prior.exists) tx.create(rentalRef, {transactionid: intent.id, orderid: intent.id, paymentIntentId: intent.id,
          mobileCheckoutId: id, mobileCheckoutCollection:'usQrCheckouts', checkoutBrand:'chargerent', ...(flow.customerReference?{customerReference:flow.customerReference}:{}),termsVersion:flow.termsVersion,termsAcceptedAt:flow.termsAcceptedAt,language:flow.language, billingOwner: OWNER, checkoutMethod: 'qr', channel: 'mobile-qr', gateway: 'STRIPE',
          stripeAccountId: flow.profile.accountId, stripeAccountCountry: flow.profile.country, stripeMode: flow.profile.mode,
          currency: flow.currency, rentalStationid: flow.stationId, rentalProvisionid: flow.provisionId,
          rentalModuleid: flow.candidate.moduleId, rentalSlotid: flow.candidate.slot, chargerid: flow.candidate.chargerId,
          // Legacy Node-RED owns records indexed by numeric `sn`, including its inventory sweep.
          // Mobile owns its string `chargerid` records. Do not add `sn` to this owner.
          status: 'vend_pending', vendState: 'attempting', rentalTime: stamp(),
          clientId: kiosk.info?.client || kiosk.info?.clientId || '', rentalLocation: kiosk.info?.location || '', rentalPlace: kiosk.info?.place || '',
          pricing: flow.pricingSnapshot, pricingSnapshot: flow.pricingSnapshot, pricingAtStart: flow.pricingSnapshot,
          gatewayoptions: flow.gatewayOption, paymentResolution: flow.gatewayOption === 'FULLPRICE' ? 'authorized' : 'captured',
          amountCents: flow.amountCents, paymentAmountCents: flow.amountCents, totalCharged: flow.gatewayOption === 'FULLPRICE' ? 0 : flow.amountCents / 100,
          customerId: typeof intent.customer === 'string' ? intent.customer : intent.customer?.id || null,
          reusablePaymentMethod: typeof intent.payment_method === 'string' ? intent.payment_method : intent.payment_method?.id || null,
          card_last4: intent.latest_charge?.payment_method_details?.card?.last4 || '',
          card_type: intent.latest_charge?.payment_method_details?.card?.brand || '', createdAt: stamp(), rentalEvents: []});
      });
      let result;
      try { result = await gateway.vend(kiosk, flow.candidate, async () => {
        await db.runTransaction(async tx => {
          const [currentSnapshot, latestKiosk, bank] = await Promise.all([tx.get(sessions.doc(id)),
            tx.get(db.collection('kiosks').doc(flow.provisionId)),
            tx.get(locks.doc(reservationId(flow.stationId, flow.candidate.moduleId, flow.candidate.chargerId)))]);
          const current = currentSnapshot.data(), latest = latestKiosk.data();
          const module = latest?.modules?.find(m => String(m.id || m.moduleid) === flow.candidate.moduleId);
          const slot = module?.slots?.find(s => Number(s.position) === flow.candidate.slot);
          const latestBindings = latest && moduleBindings(latest);
          const expectedBinding = moduleBindings(kiosk).find(b => b.moduleId === flow.candidate.moduleId);
          if (current.lease !== leaseId || ms(current.leaseUntil) <= now() || current.dispatchOwner !== leaseId ||
              current.dispatchedAt || current.cleanupState || current.cancelRequested || ms(current.expiresAt) <= now() ||
              latest?.stationid !== flow.stationId || latest.active !== true || latest.enabled === false || latest.disabled === true ||
              latest.mobileCheckout?.enabled !== true ||
              !latestBindings?.some(b => b.moduleId === expectedBinding.moduleId && b.root === expectedBinding.root && b.slotCount === expectedBinding.slotCount) ||
              !module || module.operationalEnabled === false || module.operationalState?.enabled === false || module.controlEnabled === false || module.enabled === false || module.disabled === true ||
              !slot || slot.lock || slot.locked || slot.isLocked || slot.abnormal || slot.quarantined || slot.rented === true || Number(slot.rentedUntilMs || 0) > now() ||
              bank.data()?.interactionId !== id) throw new Error('dispatch-admission-changed');
          // Recheck verification or the exact owner-approved physical test at
          // the dispatch boundary, including revocations since card entry.
          if ((await settings({...latest, provisionid: flow.provisionId}, tx)).offerVersion !== flow.offerVersion) throw new Error('dispatch-pricing-changed');
          tx.set(sessions.doc(id), {...current, dispatchedAt: stamp(), paymentIntentId: intent.id});
        });
      }); } catch (error) {
        // These guards run before the durable dispatch marker and motor publish.
        // Release the hold immediately rather than returning an opaque 503 and
        // waiting for another poll. Unknown/after-dispatch errors stay ambiguous.
        const reason = ['dispatch-admission-changed', 'dispatch-pricing-changed'].includes(error.message) ? error.message :
          ['commissioning', 'payment-methods-disabled', 'pricing', 'disabled'].includes(error.code) ? error.code : null;
        if (!reason) throw error;
        await cleanup(flow, session, intent, reason); return;
      }
      if (result.state === 'dispensed') {
        const rentedAt = result.confirmedAt;
        await db.runTransaction(async tx => {
          const [current, rental, interaction] = await Promise.all([tx.get(sessions.doc(id)), tx.get(rentalRef), tx.get(interactions.doc(id))]);
          tx.set(sessions.doc(id), {...current.data(), state: 'rented', checkoutUrl: null, rentedAt, paymentIntentId: intent.id});
          tx.set(rentalRef, {...rental.data(), status: 'rented', vendState: 'dispensed', rentalTime: rentedAt,
            overdueTime: new Date(ms(rentedAt) + Number(flow.pricingSnapshot.overdue) * 86400000).toISOString(),
            vendConfirmedAt: rentedAt, vendConfirmationSource: result.confirmationSource,
            vendAttempts: [{exitStatus: 1, moduleid: flow.candidate.moduleId, chargerid: flow.candidate.chargerId, slotid: flow.candidate.slot, respondedAt: rentedAt}],
            rentalEvents: [{eventtype: 'vend_succeeded', occurredat: rentedAt, moduleid: flow.candidate.moduleId,
              slotnumber: flow.candidate.slot, chargerid: flow.candidate.chargerId}]});
          tx.set(interactions.doc(id), {...interaction.data(), paymentIntentId: intent.id, state: 'complete', outcome: 'vend_succeeded',
            paymentResolution: flow.gatewayOption === 'FULLPRICE' ? 'authorized' : 'captured'});
        });
        await release(flow);
      } else if (result.state === 'failed') {
        await db.runTransaction(async tx => {
          const [s, r, i] = await Promise.all([tx.get(sessions.doc(id)), tx.get(rentalRef), tx.get(interactions.doc(id))]);
          tx.set(sessions.doc(id), {...s.data(), state: 'cleanup_pending', confirmedVendFailure: true, checkoutUrl: null,
            message: 'The charger was not released. We’re confirming cancellation of your payment.'});
          tx.set(rentalRef, {...r.data(), status: 'vend_failed', vendState: 'failed', paymentResolution: 'cleanup_pending'});
          tx.set(interactions.doc(id), {...i.data(), state: 'failed', outcome: 'vend_failed', paymentResolution: 'cleanup_pending'});
        });
        await release(flow); await finishFailed({...flow, paymentIntentId: intent.id}, intent);
      } else await patch(id, {state: 'verification_pending', checkoutUrl: null, message: 'We’re verifying whether your charger was released. Please do not start another rental.'});
    });
  }
  async function finishFailed(flow, intent) {
    const resolution = await cancelPayment(flow, intent);
    await db.runTransaction(async tx => {
      const [s, r, i] = await Promise.all([tx.get(sessions.doc(flow.id)), tx.get(rentals.doc(intent.id)), tx.get(interactions.doc(flow.id))]);
      if (s.data()?.confirmedVendFailure !== true) throw new Error('vend-failure-not-confirmed');
      tx.set(sessions.doc(flow.id), {...s.data(), state: 'failed', message: 'The station could not release a charger. Your payment was canceled or refunded.'});
      if (r.exists) tx.set(rentals.doc(intent.id), {...r.data(), paymentResolution: resolution});
      if (i.exists) tx.set(interactions.doc(flow.id), {...i.data(), paymentResolution: resolution});
    });
  }
  function withQrSource(value) {if(!value)return null;const url=new URL(value);url.searchParams.set('source','qr_landing_page');return url.href;}
  async function status(id, token) {
    let flow = await read(id, token);
    // Reconciliation also runs independently in the server worker.
    if (['creating', 'checkout_open'].includes(flow.state)) { await reconcile(id); flow = await read(id, token); }
    const rental = flow.paymentIntentId ? (await rentals.doc(flow.paymentIntentId).get()).data() : null;
    const contact=flow.emailEnabled?(await contacts.doc(id).get()).data():null;
    const receipt = rental && rental.vendState === 'dispensed' && receiptService?.link({rentalId: flow.paymentIntentId, rental});
    const paymentConfirmed = Boolean(flow.paymentConfirmedAt || rental?.transactionid === flow.paymentIntentId && rental?.billingOwner === OWNER);
    return {checkoutId: id, stationId: flow.stationId, state: isSupportBillingClose(rental) && !physicalReturnTime(rental) ? (rental.paymentSettlement?.status === 'completed' ? 'closed' : 'closing') : rental?.returnTime ? 'returned' : rental?.status === 'purchased' ? 'purchased' : flow.state,
      customerReference: flow.customerReference || null, paymentConfirmed,
      supportUrl: withQrSource(receiptService?.supportUrl?.({brand: 'chargerent', customerReference: paymentConfirmed ? flow.customerReference : null,
        clientId: rental?.clientId || rental?.clientid || flow.clientId,
        stationId: flow.stationId, chargerId: flow.candidate?.chargerId,
        country: flow.profile?.country, language: flow.language}) || null),
      ...(flow.state === 'checkout_open' ? {checkoutUrl: flow.checkoutUrl, checkoutUiMode: flow.checkoutUiMode || 'hosted'} : {}),
      pendingConsent:flow.pendingConsent===true,expiresAt: flow.expiresAt, slot: flow.state === 'rented' ? flow.candidate.slot : null, rentedAt: flow.rentedAt || null,
      returnedAt: rental ? physicalReturnTime(rental) || null : null, currency: flow.currency, amountCents: flow.amountCents,
      finalChargeCents: rental?.paymentSettlement?.status === 'completed' ? rental.paymentSettlement.finalChargeCents : null,
      receiptUrl: receipt?.receiptUrl || null, notificationEmail:contact?.email||null,emailEnabled:flow.emailEnabled===true,emailState:flow.emailState||null,smsEnabled: flow.smsEnabled, smsState: flow.smsState || null, message: flow.message || null};
  }
  async function payment(id, token, ip = 'unknown') {
    const flow = await read(id, token);
    await rateLimit(ip, 'payment', 12);
    const payable = value => ['embedded','elements'].includes(value.checkoutUiMode) && value.state === 'checkout_open' &&
      !value.cancelRequested && !value.dispatchedAt && !value.cleanupState && ms(value.expiresAt) > now();
    if (!payable(flow)) fail(409, 'payment-closed', 'This reservation is no longer open for payment. Check your rental status.');
    const kiosk = await loadStation(flow.stationId), current = await settings(kiosk);
    if (kiosk.provisionid !== flow.provisionId || current.offerVersion !== flow.offerVersion)
      fail(409, 'pricing-changed', 'The station settings changed. Cancel this reservation and check availability again.');
    // Recheck physical stock immediately before revealing any card fields.
    const inventory = flow.pendingConsent?await available(kiosk):await gateway.availability(kiosk);
    if (inventory.state !== 'available' || (flow.pendingConsent?!inventory.candidates.length:!inventory.candidates.some(c => c.moduleId === flow.candidate.moduleId &&
        c.chargerId === flow.candidate.chargerId && c.slot === flow.candidate.slot)))
      fail(409, 'unavailable', 'Your charger is no longer available. Cancel this reservation and check again.');
    const publishableKey = await browserKey(flow.profile), client = await stripe(flow);
    const session = await client.checkout.sessions.retrieve(flow.checkoutSessionId);
    if (session.id !== flow.checkoutSessionId || session.client_reference_id !== id ||
        session.metadata?.chargerent_mobile_checkout !== id || session.livemode !== (flow.profile.mode === 'live') ||
        session.ui_mode !== (flow.checkoutUiMode==='elements'?'elements':'embedded_page') || session.status !== 'open' || !session.client_secret)
      fail(409, 'payment-closed', 'Payment status changed. Please check your rental status.');
    if (!payable(await read(id, token))) fail(409, 'payment-closed', 'This reservation is no longer open for payment.');
    return {integration:'payment_intents', checkoutPolicy:flow.checkoutPolicy, publishableKey, clientSecret: session.client_secret,checkoutUiMode:flow.checkoutUiMode,emailLocked:Boolean(session.customer_email),returnUrl:flow.checkoutParams.return_url};
  }
  async function reserve(id,token,input,ip='unknown'){
    const flow=await read(id,token);
    if(input.accepted!==true||input.termsVersion!==TERMS_VERSION)fail(400,'terms','Please accept the current rental terms before paying.');
    const kiosk=await loadStation(flow.stationId),config=await settings(kiosk);
    if(kiosk.provisionid!==flow.provisionId||config.offerVersion!==flow.offerVersion)fail(409,'pricing-changed','The station settings changed. Please reload before paying.');
    const {normalizeQrCustomerDetails}=await import('./qrCheckoutProfile.mjs');
    let details; try {details=normalizeQrCustomerDetails(config.qrProfile,input.customerDetails);} catch(error) {fail(400,'customer-details',error.message);}
    const email=details?.email?.toLowerCase()||null;
    if(flow.checkoutUiMode!=='elements'||flow.state!=='checkout_open'||flow.cancelRequested||flow.cleanupState||flow.dispatchedAt||ms(flow.expiresAt)<=now())fail(409,'payment-closed','This checkout is no longer open. Please start again.');
    if(!flow.pendingConsent){
      const contact=(await contacts.doc(id).get()).data();
      if((contact?.email||null)!==email)fail(409,'email-changed','The email for this payment is already saved. Start a new checkout to change it.');
      return status(id,token);
    }
    await rateLimit(ip,'reserve',8);
    const inventory=await available(kiosk);
    if(!inventory.candidates.length)fail(409,'unavailable','No charger is available now. Please check again.');
    const client=await stripe(flow),checkout=await client.checkout.sessions.retrieve(flow.checkoutSessionId);
    if(checkout.id!==flow.checkoutSessionId||checkout.status!=='open'||checkout.client_reference_id!==id||checkout.metadata?.chargerent_mobile_checkout!==id||checkout.livemode!==(flow.profile.mode==='live'))fail(409,'payment-closed','This payment is no longer open.');
    if(details){
      const intent=checkout.payment_intent;
      await client.customers.update(typeof intent.customer==='string'?intent.customer:intent.customer.id,{name:`${details.firstName} ${details.lastName}`,email,phone:details.phone});
      await client.paymentIntents.update(intent.id,{receipt_email:email});
    }
    const expiresAt=new Date(now()+600000).toISOString();
    await db.runTransaction(async tx=>{
      const ref=sessions.doc(id),current=(await tx.get(ref)).data();
      const contactRef=contacts.doc(id),contact=(await tx.get(contactRef)).data();
      const bankRefs=inventory.candidates.map(c=>locks.doc(reservationId(flow.stationId,c.moduleId,c.chargerId)));
      const bankLocks=await Promise.all(bankRefs.map(r=>tx.get(r)));
      if(!current||current.state!=='checkout_open'||current.cancelRequested||current.cleanupState||current.dispatchedAt||ms(current.expiresAt)<=now())fail(409,'payment-closed','This checkout is no longer open.');
      if(!current.pendingConsent){if((contact?.email||null)!==email)fail(409,'email-changed','This checkout is already being processed.');return;}
      const index=bankLocks.findIndex(s=>!s.exists||ms(s.data().expiresAt)<=now());
      if(index<0)fail(409,'busy','The charger was just reserved. Please check again.');
      const candidate=inventory.candidates[index];
      tx.set(ref,{...current,candidate,pendingConsent:false,emailEnabled:Boolean(email),termsAcceptedAt:stamp(),termsVersion:TERMS_VERSION,expiresAt,updatedAt:stamp()});
      tx.set(bankRefs[index],{interactionId:id,installationId:`mobile-${id}`,stationId:flow.stationId,moduleId:candidate.moduleId,chargerSn:candidate.chargerId,slot:candidate.slot,expiresAt:new Date(expiresAt),updatedAt:new Date(now())});
      tx.create(interactions.doc(id),{id,...(flow.customerReference?{customerReference:flow.customerReference}:{}),channel:'mobile-qr',installationId:`mobile-${id}`,stationId:flow.stationId,provisionId:flow.provisionId,moduleId:candidate.moduleId,chargerSn:candidate.chargerId,reservedSlot:candidate.slot,billingOwner:OWNER,stripeMode:flow.profile.mode,stripeAccountCountry:flow.profile.country,stripeAccountId:flow.profile.accountId,currency:flow.currency,amountCents:flow.amountCents,gatewayOption:flow.gatewayOption,pricingSnapshot:flow.pricingSnapshot,pricingAcceptedAt:stamp(),termsVersion:TERMS_VERSION,language:flow.language,reservationExpiresAt:new Date(expiresAt),state:'reserved',outcome:'pending',createdAt:new Date(now())});
      if(details)tx.create(contactRef,{...details,email,receiptConsent:true,consentVersion:'mobile-email-return-v1',consentAt:stamp(),stationId:flow.stationId});
    });
    return status(id,token);
  }
  async function cancel(id, token) {
    const flow = await read(id, token);
    if (flow.dispatchedAt || ['rented', 'verification_pending'].includes(flow.state)) fail(409, 'already-started', 'The station is already processing this rental. Please wait for its result.');
    await patch(id, {cancelRequested: true}); await reconcile(id); return status(id, token);
  }
  async function persistReturn(report, eventId = tokenHash(JSON.stringify(report))) {
    const eventRef = db.collection('usQrCheckoutReturns').doc(eventId);
    await db.runTransaction(async tx => {
      if (!(await tx.get(eventRef)).exists) tx.create(eventRef, {state: 'pending', report, receivedAt: stamp()});
    });
    return eventId;
  }
  async function returned(report, eventId = tokenHash(JSON.stringify(report))) {
    await persistReturn(report, eventId);
    const eventRef = db.collection('usQrCheckoutReturns').doc(eventId);
    if (['completed','ignored_closed_rental'].includes((await eventRef.get()).data()?.state)) return;
    const kiosk = await loadStation(report.stationId, {allowDisabled: true});
    // Disabled checkout still accepts real returns; the proven MQTT binding remains required.
    if (kiosk.provisionid !== report.provisionId || !await gateway.verifyReturn(kiosk, report)) return;
    const matches = await rentals.where('chargerid', '==', report.chargerId).get();
    const matching = matches.docs.filter(d => d.data().billingOwner === OWNER && d.data().mobileCheckoutCollection === 'usQrCheckouts' &&
      d.data().vendState === 'dispensed' && ms(d.data().rentalTime) < ms(report.receivedAt));
    const candidates = matching.filter(d => !isManuallyClosedRental(d.data()) &&
      (!d.data().returnTime || d.data().returnTimeEstimated === true && !report.receivedAtEstimated && ms(report.receivedAt) <= ms(d.data().returnTime)) &&
      d.data().vendState === 'dispensed' && ms(d.data().rentalTime) < ms(report.receivedAt));
    if (!candidates.length && matching.some(d=>isManuallyClosedRental(d.data()))) {
      await db.runTransaction(async tx=>{
        const current=(await tx.get(eventRef)).data();
        if(current?.state==='pending')tx.set(eventRef,{...current,state:'ignored_closed_rental',ignoredAt:stamp()});
      });
      return;
    }
    if (candidates.length !== 1) return; // Ambiguous reused serials require inspection.
    const ref = candidates[0].ref;
    await db.runTransaction(async tx => {
      const [rentalSnapshot, eventSnapshot] = await Promise.all([tx.get(ref), tx.get(eventRef)]);
      const rental = rentalSnapshot.data();
      const flowRef = sessions.doc(rental.mobileCheckoutId), currentFlow = (await tx.get(flowRef)).data();
      if (['completed','ignored_closed_rental'].includes(eventSnapshot.data()?.state)) return;
      if (isManuallyClosedRental(rental)) {
        tx.set(eventRef,{...eventSnapshot.data(),state:'ignored_closed_rental',ignoredAt:stamp()});
        return;
      }
      if (rental.returnTime && !(rental.returnTimeEstimated === true && !report.receivedAtEstimated && ms(report.receivedAt) <= ms(rental.returnTime)) || rental.billingOwner !== OWNER) return;
      tx.set(ref, {...rental, status: 'returned', returnTime: report.receivedAt, returnStationid: report.stationId,
        returnTimeEstimated: report.receivedAtEstimated === true,
        returnBillingPolicy: report.receivedAtEstimated ? 'review_required' : null,
        paymentSettlement: {...rental.paymentSettlement, status: 'processing'},
        returnProvisionid: report.provisionId, returnModuleid: report.moduleId, returnSlotid: report.slot,
        returnType: 'kiosk', physicalReturnStatus: 'returned', returnConfirmationSource: 'mobile_mqtt_return_and_inventory',
        rentalEvents: [...(rental.rentalEvents || []), {eventtype: 'return_confirmed', occurredat: report.receivedAt,
          moduleid: report.moduleId, slotnumber: report.slot, chargerid: report.chargerId}]});
      tx.set(eventRef, {...eventSnapshot.data(), state: 'completed', rentalId: ref.id, completedAt: stamp()});
      if (currentFlow) tx.set(flowRef, {...currentFlow, state: 'rented'});
    });
  }
  async function settle(id) {
    const preview = (await sessions.doc(id).get()).data();
    if (preview?.state !== 'rented' || !preview.paymentIntentId) return;
    const previewRental = (await rentals.doc(preview.paymentIntentId).get()).data();
    if (!previewRental?.returnTime && now() < ms(previewRental?.rentalTime) + Number(preview.pricingSnapshot.overdue) * 86400000) return;
    return lease(id, async (flow, leaseId) => {
      if (flow.state !== 'rented' || !flow.paymentIntentId) return;
      const ref = rentals.doc(flow.paymentIntentId), rental = (await ref.get()).data();
      if (!rental || rental.billingOwner !== OWNER || rental.vendState !== 'dispensed') return;
      if (rental.returnTimeEstimated === true && rental.returnBillingPolicy === 'review_required') return;
      const dueAt = ms(rental.rentalTime) + Number(flow.pricingSnapshot.overdue) * 86400000;
      if (!rental.returnTime && now() < dueAt) return;
      if (!rental.returnTime) {
        // A lost return event or offline station must not turn into a non-return
        // capture. Check the entire enabled US fleet before collecting the cap.
        const observations = await db.collection('usQrCheckoutReturns').where('report.chargerId', '==', rental.chargerid).get();
        if (observations.docs.some(doc => doc.data().state === 'pending' && ms(doc.data().report.receivedAt) >= ms(rental.rentalTime))) throw new Error('unresolved-return-evidence');
        const fleet = await db.collection('kiosks').where('mobileCheckout.returnPathVerified', '==', true).get();
        if (!gateway.stock || !fleet.docs.length) throw new Error('non-return-proof-unavailable');
        for (const doc of fleet.docs) {
          const stationKiosk = {...doc.data(), provisionid: doc.id};
          if (!/^US8\d{3}$/.test(stationKiosk.stationid)) continue;
          const reports = await gateway.stock(stationKiosk);
          const present = reports.flatMap(report => report.slots).some(slot => slot.present && slot.chargerId === rental.chargerid);
          if (present) {
            await db.runTransaction(async tx => {const current = (await tx.get(ref)).data();
              if (!current.returnTime) tx.set(ref, {...current, status: 'returned', returnTime: stamp(), returnTimeEstimated: true,
                returnType: 'inventory-recovered', physicalReturnStatus: 'returned', returnBillingPolicy: 'review_required',
                paymentSettlement: {...current.paymentSettlement, status: 'review_required'},
                returnStationid: stationKiosk.stationid, returnProvisionid: stationKiosk.provisionid});});
            return;
          }
        }
      }
      const elapsed = rental.returnTime ? Math.max(1, ms(rental.returnTime) - ms(rental.rentalTime)) : Number.MAX_SAFE_INTEGER;
      const calculated = returnCharge(flow.pricingSnapshot, elapsed);
      const target = Math.round(calculated.totalCharged * 100);
      if (rental.paymentSettlement?.status === 'completed' && rental.paymentSettlement.finalChargeCents === target) {
        await patch(id, {state: rental.returnTime ? 'returned' : 'purchased', smsPending: Boolean(rental.returnTime && flow.smsEnabled && (!isSupportBillingClose(rental) || physicalReturnTime(rental)))}); return;
      }
      await db.runTransaction(async tx => {const current = (await tx.get(ref)).data();
        tx.set(ref, {...current, paymentSettlement: {...current.paymentSettlement, status: 'processing'}});});
      const client = await stripe(flow);
      const beforeMoney = () => db.runTransaction(async tx => {
        const [latestSession, latestRental] = await Promise.all([tx.get(sessions.doc(id)), tx.get(ref)]);
        if (latestSession.data()?.lease !== leaseId || ms(latestSession.data()?.leaseUntil) <= now() ||
            latestRental.data()?.returnTime !== rental.returnTime ||
            latestRental.data()?.returnBillingPolicy !== rental.returnBillingPolicy) throw new Error('billing-admission-changed');
      });
      let intent = await client.paymentIntents.retrieve(flow.paymentIntentId, {expand: ['latest_charge']});
      validatePayment(flow, intent);
      let finalId = rental.finalPaymentIntentId || null;
      if (intent.status === 'requires_capture') {
        if (target <= intent.amount && target > 0) {await beforeMoney(); await client.paymentIntents.capture(intent.id, {amount_to_capture: target}, {idempotencyKey: `mobile-capture-${id}-${target}`});}
        else if (!target) {await beforeMoney(); await client.paymentIntents.cancel(intent.id, {}, {idempotencyKey: `mobile-zero-${id}`});}
      }
      intent = await client.paymentIntents.retrieve(flow.paymentIntentId, {expand: ['latest_charge']});
      const originalPaid = intent.status === 'succeeded' ? intent.amount_received : 0;
      let operation = rental.mobileFinalPayment || null;
      if (!finalId && (operation || target > originalPaid)) {
        if (!rental.customerId || !rental.reusablePaymentMethod) throw new Error('final-payment-action-required');
        operation = await db.runTransaction(async tx => {
          const current = (await tx.get(ref)).data();
          if (current.mobileFinalPayment) return current.mobileFinalPayment;
          const value = {key: `mobile-final-${id}`, createdAt: stamp(), params: {
            amount: target - originalPaid, currency: flow.currency, customer: rental.customerId,
            payment_method: rental.reusablePaymentMethod, off_session: true, confirm: true,
            metadata: {chargerent_rental: flow.paymentIntentId, billing_owner: OWNER,
              chargerent_mobile_rental: flow.paymentIntentId, chargerent_mobile_checkout: id}}};
          tx.set(ref, {...current, mobileFinalPayment: value}); return value;
        });
        if (now() - ms(operation.createdAt) >= 23 * 3600000) throw new Error('final-payment-recovery-required');
        // Recover this immutable operation even if a late return changed the
        // desired total while Stripe's original response was lost.
        let extra;
        try {await beforeMoney(); extra = await client.paymentIntents.create(operation.params, {idempotencyKey: operation.key});}
        catch (error) {
          if (error.payment_intent?.id) {
            const pending = error.payment_intent;
            await db.runTransaction(async tx => {const current = (await tx.get(ref)).data(); tx.set(ref,
              {...current, finalPaymentIntentId: pending.id, mobileFinalPayment: {...operation, state: pending.status || 'requires_review'}});});
          }
          throw error;
        }
        finalId = extra.id;
        await db.runTransaction(async tx => {const current = (await tx.get(ref)).data(); tx.set(ref,
          {...current, finalPaymentIntentId: extra.id, mobileFinalPayment: {...operation, state: extra.status}});});
      }
      const priorExtra = finalId ? await client.paymentIntents.retrieve(finalId, {expand: ['latest_charge']}) : null;
      if (priorExtra && (priorExtra.currency !== flow.currency || priorExtra.livemode !== (flow.profile.mode === 'live') ||
          priorExtra.metadata?.chargerent_mobile_rental !== flow.paymentIntentId || priorExtra.status !== 'succeeded')) throw new Error('final-payment-action-required');
      if (priorExtra && intent.status === 'requires_capture') {await beforeMoney(); await client.paymentIntents.cancel(intent.id, {}, {idempotencyKey: `mobile-release-original-${id}`});}
      // Compute net processor amounts, including a non-return payment adjusted after a late return.
      const all = [await client.paymentIntents.retrieve(flow.paymentIntentId, {expand: ['latest_charge']})];
      if (finalId) all.push(await client.paymentIntents.retrieve(finalId, {expand: ['latest_charge']}));
      let gross = all.reduce((n, p) => n + (p.status === 'succeeded' ? p.amount_received : 0), 0);
      let refunded = all.reduce((n, p) => n + Number(p.latest_charge?.amount_refunded || 0), 0);
      let refundDue = Math.max(0, gross - refunded - target);
      for (const pi of [...all].reverse()) if (refundDue > 0 && pi.status === 'succeeded') {
        const amount = Math.min(refundDue, pi.amount_received - Number(pi.latest_charge?.amount_refunded || 0));
        if (!amount) continue;
        await beforeMoney();
        const refund = await client.refunds.create({payment_intent: pi.id, amount}, {idempotencyKey: `mobile-refund-${id}-${target}-${pi.id}`});
        if (refund.status !== 'succeeded') throw new Error('refund-pending'); refundDue -= amount;
      }
      const observe = require('./rentalReceipt').createStripeReceiptObserver({getStripeClientForAccount: async () => client});
      const observed = await observe({rentalId: flow.paymentIntentId, rental: {...rental, finalPaymentIntentId: finalId}});
      if (observed.state !== 'settled' || observed.finalChargeCents !== target) throw new Error('settlement-verification-pending');
      refunded = observed.refundedCents; gross = target + refunded;
      await db.runTransaction(async tx => {
        const [currentSnapshot, sessionSnapshot] = await Promise.all([tx.get(ref), tx.get(sessions.doc(id))]);
        const current = currentSnapshot.data();
        if (current.returnTime !== rental.returnTime) return; // Recalculate a racing physical return in the next pass.
        const released = observed.releasedCents;
        tx.set(ref, {...current, ...calculated, status: rental.returnTime ? 'returned' : 'purchased',
          totalCharged: target / 100, totalCaptured: gross / 100, totalRefunded: refunded / 100, totalReleased: released / 100,
          paymentResolution: target ? 'captured' : refunded ? 'refunded' : 'released',
          paymentSettlement: {status: 'completed', finalChargeCents: target, refundCents: refunded, releasedCents: released, settledAt: stamp()},
          stripeReturnSettlement: {status: 'completed', owner: OWNER, totalCharged: target / 100, settledAt: stamp()},
          ...(refunded ? {refundStatus: 'refunded', refundAmount: refunded / 100} : {})});
        tx.set(sessions.doc(id), {...sessionSnapshot.data(), state: current.returnTime ? 'returned' : 'purchased', smsPending: Boolean(current.returnTime && flow.smsEnabled && (!isSupportBillingClose(current) || physicalReturnTime(current))),emailPending:Boolean(current.returnTime&&flow.emailEnabled&&(!isSupportBillingClose(current)||physicalReturnTime(current)))});
      });
    });
  }
  async function notifyEmail(id) {
    if(!sendReturnEmail||!receiptService)return;
    const ref=sessions.doc(id),flow=(await ref.get()).data();
    if(!flow?.emailEnabled||!flow.paymentIntentId||['sending','sent','needs_review'].includes(flow.emailState))return;
    const rental=(await rentals.doc(flow.paymentIntentId).get()).data();
    if(!rental?.returnTime||isSupportBillingClose(rental)&&!physicalReturnTime(rental)||rental.vendState!=='dispensed'||rental.paymentSettlement?.status!=='completed')return;
    const contact=(await contacts.doc(id).get()).data();
    if(!contact?.receiptConsent||!contact.email)return;
    const link=receiptService.link({rentalId:flow.paymentIntentId,rental});if(!link)return;
    const url=new URL(link.receiptUrl),key=url.hash.slice(1)||url.searchParams.get('key');
    // The receipt service independently verifies physical dispensing/return and
    // observed Stripe settlement. No mail on a browser callback or an estimate.
    const receipt=await receiptService.read(link.transactionId,key);
    if(receipt.status!=='returned'||receipt.payment?.state!=='settled'||receipt.payment.finalChargeCents!==rental.paymentSettlement.finalChargeCents)return;
    const claimed=await db.runTransaction(async tx=>{const current=(await tx.get(ref)).data();
      if(!current?.emailEnabled||['sending','sent','needs_review'].includes(current.emailState))return false;
      tx.set(ref,{...current,emailState:'sending',emailStartedAt:stamp()});return true;});
    if(!claimed)return;
    try{
      const result=await sendReturnEmail({to:contact.email,...receiptEmail({receipt,url:link.receiptUrl,language:flow.language,returnConfirmation:true})});
      if(!result?.messageId||!result.accepted?.some(address=>String(address).toLowerCase()===contact.email.toLowerCase()))throw Error('email-acceptance-unknown');
      await patch(id,{emailState:'sent',emailPending:false,emailMessageId:result.messageId,emailAcceptedAt:stamp()});
    }catch{await patch(id,{emailState:'needs_review',emailPending:false});}
  }
  async function notify(id) {
    if (!sendSms) return;
    const ref = sessions.doc(id), flow = (await ref.get()).data();
    if (!flow?.smsEnabled || ['sending', 'sent', 'needs_review', 'opted_out'].includes(flow.smsState) || !flow.paymentIntentId) return;
    const rental = (await rentals.doc(flow.paymentIntentId).get()).data();
    if (!rental?.returnTime || isSupportBillingClose(rental) && !physicalReturnTime(rental) || rental.paymentSettlement?.status !== 'completed') return;
    const contact = (await contacts.doc(id).get()).data(); if (contact?.consent !== true) return;
    const claimed = await db.runTransaction(async tx => { const current = (await tx.get(ref)).data();
      if (['sending', 'sent', 'needs_review', 'opted_out'].includes(current.smsState)) return false;
      tx.set(ref, {...current, smsState: 'sending', smsStartedAt: stamp()}); return true; });
    if (!claimed) return;
    const receipt = receiptService?.link({rentalId: flow.paymentIntentId, rental});
    const total = money(rental.paymentSettlement.finalChargeCents, flow.currency);
    try {
      const result = await sendSms({to: contact.phone, body: flow.language==='es'?`Chargerent: Cargador devuelto. Total cobrado: ${total}. ${receipt?`Recibo: ${receipt.receiptUrl} `:''}Responde STOP para darte de baja.`:`Chargerent: Charger returned. Total charged: ${total}. ${receipt ? `Receipt: ${receipt.receiptUrl} ` : ''}Reply STOP to opt out.`});
      if (!result?.sid) throw new Error('sms-acceptance-unknown');
      await patch(id, {smsState: 'sent', smsPending: false, smsMessageId: result.sid, smsAcceptedAt: stamp()});
    } catch (error) {
      // A network error may follow acceptance. Never blindly send a duplicate.
      await patch(id, {smsState: Number(error.code) === 21610 ? 'opted_out' : 'needs_review', smsPending: false});
    }
  }
  async function tick({skipSettlement = false} = {}) {
    const pendingReturns = await db.collection('usQrCheckoutReturns').where('state', '==', 'pending').get();
    for (const doc of pendingReturns.docs) {
      try { await returned(doc.data().report, doc.id); } catch { /* Durable observation retries on the next pass. */ }
    }
    const docs = await sessions.where('state', 'in', ['creating', 'checkout_open', 'dispatching', 'rented', 'cleanup_pending']).get();
    let failed = 0;
    for (const doc of docs.docs) {
      try { await reconcile(doc.id); if (!skipSettlement) await settle(doc.id); await notify(doc.id); await notifyEmail(doc.id); }
      catch { failed++; }
    }
    const notifications = await sessions.where('smsPending', '==', true).get();
    for (const doc of notifications.docs) {try {await notify(doc.id);} catch {failed++;}}
    const emails=await sessions.where('emailPending','==',true).get();
    for(const doc of emails.docs){try{await notifyEmail(doc.id);}catch{failed++;}}
    return {checked: docs.size, failed};
  }
  return {station,stationInfo, start, status, payment, reserve, cancel, reconcile, returned, persistReturn, settle, notify, notifyEmail, tick, loadStation};
}
module.exports = {OWNER, mobileOffer, createUsQrCheckout};
