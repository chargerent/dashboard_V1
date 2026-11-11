// Activity is an audit trail. Summaries use explicit physical/payment evidence;
// reader readiness and a successful command alone do not establish a rental.
export const rentalEventTypes = new Set(['rental_paid', 'payment_authorized', 'charger_reserved', 'reservation_released',
    'payment_timed_out', 'payment_declined', 'payment_approved', 'charger_dispense_failed', 'charger_dispensed',
    'charger_rented', 'charger_returned', 'charger_purchased', 'rental_refunded', 'rental_canceled', 'rental_failed',
    'interaction_failed', 'interaction_timed_out', 'checkout_state_changed', 'checkout_failed',
    'local_checkout_overdue', 'local_checkout_overdue_resolved']);
export const activityMillis = value => value?.toMillis?.() || value?.toDate?.().getTime() || (value ? new Date(value).getTime() || 0 : 0);
const at = e => activityMillis(e.occurredAt || e.openedAt || e.updatedAt);
const state = e => e.details?.localState || e.currentValue || '';
const readerWaitStates = new Set(['reserved', 'creating', 'reader_preparing', 'payment_requesting', 'payment_created',
    'awaiting_payment', 'waiting_for_input', 'authorizing', 'preparing']);
export function isReaderStandby(kiosk) {
    const current = kiosk?.localCheckout;
    return kiosk?.localController?.idleCardCollection === true && readerWaitStates.has(state(current || {})) &&
        !current?.details?.failure && !current?.details?.failureReason &&
        (!current?.details?.money || current.details.money === 'pending');
}
export const rentalIdentities = e => [e.details?.localTransactionId, e.localTransactionId, e.details?.rentalId, e.rentalId,
    e.transactionId, e.paymentIntentId, e.details?.paymentIntentId].filter(Boolean);
export const sortRentalEvents = events => [...new Map(events.map(e => [e.id, e])).values()].sort((a, b) =>
    at(a) - at(b) || (a.details?.sequence ?? 0) - (b.details?.sequence ?? 0));
export function groupRentalActivity(activityEvents, relatedEvents = [], records = {}) {
    const aliases = new Map();
    Object.values(records).forEach(r => {
        const key = r.localTransactionId || r.id;
        [r.id, r.transactionid, r.paymentIntentId, r.localTransactionId].filter(Boolean).forEach(id => aliases.set(id, key));
    });
    [...activityEvents, ...relatedEvents].forEach(e => {
        if (e.details?.localTransactionId) rentalIdentities(e).forEach(id => aliases.set(id, e.details.localTransactionId));
    });
    const keyFor = e => {const ids = rentalIdentities(e);return ids.map(id => aliases.get(id)).find(Boolean) || ids[0];};
    const grouped = new Map(), items = [];
    activityEvents.forEach(e => {
        const transactionKey = keyFor(e);
        if (!transactionKey || e.category !== 'interaction' || !rentalEventTypes.has(e.type)) {
            items.push({key: e.id, type: 'event', event: e, occurredAt: at(e)});return;
        }
        const key = `${e.stationId}:${transactionKey}`;
        if (!grouped.has(key)) {
            const group = {key, type: 'interaction', cardKind: 'rental', transactionKey, events: [], occurredAt: 0};
            grouped.set(key, group);items.push(group);
        }
        const group = grouped.get(key);group.events.push(e);group.occurredAt = Math.max(group.occurredAt, at(e));
    });
    grouped.forEach(group => {
        const stationId = group.events[0].stationId;
        group.events = sortRentalEvents([...group.events, ...relatedEvents.filter(e => e.stationId === stationId && keyFor(e) === group.transactionKey)]);
        group.cardEvent = group.events[0];
        group.rentalRecord = Object.values(records).find(r => [r.localTransactionId, r.id, r.paymentIntentId, r.transactionid].includes(group.transactionKey)) || null;
    });
    return items.sort((a, b) => b.occurredAt - a.occurredAt);
}
export function validDispense(record, events) {
    const confirmed = events.find(e => state(e) === 'dispense_succeeded' || e.type === 'charger_dispensed');
    if (confirmed) return {confirmed: true, at: at(confirmed), source: 'controller_and_inventory'};
    const audit = record?.chargerid && record?.rentalModuleid && Number(record.rentalSlotid) > 0 && record?.rentalEvents?.find(e => e.eventtype === 'vend_succeeded' && e.occurredat &&
        String(e.moduleid || record.rentalModuleid) === String(record.rentalModuleid) &&
        Number(e.slotnumber || record.rentalSlotid) === Number(record.rentalSlotid) &&
        String(e.chargerid || record.chargerid) === String(record.chargerid));
    const attempt = record?.vendAttempts?.some(a => (!a.chargerId || String(a.chargerId) === String(record.chargerid)) &&
        (Number(a.exitStatus) === 1 || a.status === 'succeeded' || a.state === 'dispensed'));
    const source = ['local_correlated_ack_and_absence', 'popup_sn', 'fresh_status_watchdog', 'ctf7_correlated_ack', 'ctf7_correlated_fresh_absence'].includes(record?.vendConfirmationSource);
    const identity = record?.chargerid && record?.rentalModuleid && Number(record.rentalSlotid) > 0;
    const legacyInventoryProof = ['popup_sn', 'fresh_status_watchdog'].includes(record?.vendConfirmationSource);
    if (audit || identity && record?.vendState === 'dispensed' && source && (attempt || legacyInventoryProof)) return {confirmed: true, at: activityMillis(audit?.occurredat || record.rentalTime), source: record?.vendConfirmationSource || 'vend_audit'};
    return {confirmed: false, at: null};
}
const cents = v => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null;
const major = v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.round(Number(v) * 100) : null;
export function rentalPayment(record, events) {
    const resolution = String(record?.paymentResolution || '').toLowerCase();
    const rawCurrency = String(record?.currency || record?.pricing?.currency || '').toUpperCase();
    const currency = ({US: 'USD', CAN: 'CAD', CA: 'CAD', FR: 'EUR'})[rawCurrency] || rawCurrency;
    // Older return markers can be "completed" without any processor totals.
    // Select a completed financial observation, rather than letting that marker
    // hide the confirmed amounts saved by the settlement worker.
    const settlement = [record?.stripeReturnSettlement, record?.paymentSettlement].find(s =>
        s?.status === 'completed' && cents(s.finalChargeCents) !== null);
    const free = record?.paymentMode === 'offline' && record?.paymentRequired === false;
    const authorized = resolution === 'authorized' || !record && events.some(e => e.details?.money === 'authorized');
    const upfront = cents(record?.paymentAmountCents ?? record?.amountCents ?? record?.authorizedAmountCents);
    const manual = String(record?.gatewayoptions || record?.gatewayOption).toUpperCase() === 'FULLPRICE' || record?.initialAuthorizationOnly === true;
    const confirmedSettlement = settlement && cents(settlement.finalChargeCents) !== null;
    let charged = confirmedSettlement ? cents(settlement.finalChargeCents) : free ? 0 : authorized ? 0 :
        resolution === 'captured' ? major(record?.totalCaptured ?? record?.totalCharged) : null;
    if (charged === null && resolution === 'captured' && !record?.returnTime && !record?.localSettlement?.state?.includes('pending')) charged = upfront;
    return {currency, chargedCents: charged, heldCents: authorized ? upfront : 0,
        releasedCents: confirmedSettlement ? cents(settlement.releasedCents ?? settlement.releasedAmountCents) : null,
        refundedCents: confirmedSettlement ? cents(settlement.refundCents ?? settlement.refundedCents ?? settlement.refundedAmountCents) : null,
        pending: !free && !confirmedSettlement && ['returned', 'refunded', 'purchased'].includes(record?.status),
        manual, free};
}
export function summarizeRental(events, record, kiosk) {
    const ordered = sortRentalEvents(events), last = ordered.at(-1) || {}, physical = validDispense(record, ordered);
    const returned = !!record?.returnTime || ordered.some(e => e.type === 'charger_returned' || state(e) === 'return_recorded');
    const purchased = record?.status === 'purchased' || ordered.some(e => e.type === 'charger_purchased');
    const errors = ordered.filter(e => ['error', 'critical'].includes(e.severity) && e.type !== 'payment_declined');
    const lastFailureAt = Math.max(0, ...errors.map(at));
    const recovered = errors.length > 0 && ordered.some(e => ['payment_not_created', 'payment_voided', 'payment_refunded', 'ui_reloaded'].includes(state(e)) && at(e) >= lastFailureAt);
    const currentMatches = kiosk?.localCheckout?.transactionId === (record?.localTransactionId || ordered.find(e => e.transactionId)?.transactionId);
    const customerActivity = ordered.some(e => ['processing', 'approved', 'dispensing', 'releasing', 'card_declined'].includes(state(e)) ||
        ['payment_authorized', 'payment_approved', 'rental_paid', 'payment_declined'].includes(e.type));
    const idle = !record && !physical.confirmed && !customerActivity &&
        currentMatches && isReaderStandby(kiosk);
    const noPayment = ordered.some(e => state(e) === 'payment_not_created');
    const declined = ordered.some(e => e.type === 'payment_declined');
    const cancelled = ordered.some(e => ['cancelled', 'payment_voided'].includes(state(e)) || e.type === 'rental_canceled');
    const needsReview = ['verification_pending', 'recovering', 'dispense_uncertain'].includes(state(last)) || record?.localSettlement?.state === 'verification_pending';
    const failed = errors.length > 0 && !recovered;
    const unconfirmed = record?.status === 'rented' && !physical.confirmed;
    const label = needsReview ? 'Needs attention' : returned ? 'Returned' : purchased ? 'Purchased' : physical.confirmed ? 'Rented — awaiting return' :
        idle ? 'Ready — waiting for a card' : recovered ? 'Recovered' : declined ? 'Declined' : failed ? 'Failed' : cancelled ? 'Canceled' :
        record?.status === 'rented' ? 'Dispense unconfirmed' : 'Checkout in progress';
    const latestIdentity = ordered.find(e => e.chargerId || e.slot);
    return {label, tone: needsReview || failed && !idle || unconfirmed ? 'error' : recovered || idle || cancelled ? 'neutral' : 'success',
        physical, returned, purchased, recovered, idle, noPayment, payment: rentalPayment(record, ordered),
        reference: String(record?.customerReference || ordered.find(e => e.details?.customerReference)?.details.customerReference || record?.localTransactionId || ordered.find(e => e.details?.localTransactionId)?.details.localTransactionId || ordered.find(e => e.transactionId)?.transactionId || '').slice(-10).toUpperCase(),
        slot: record?.rentalSlotid || latestIdentity?.slot, chargerId: record?.chargerid || latestIdentity?.chargerId,
        rentedAt: record?.rentalTime || (physical.at ? new Date(physical.at).toISOString() : null),
        returnedAt: record?.returnTime || ordered.find(e => e.type === 'charger_returned')?.occurredAt,
        failure: errors.at(-1)?.details?.failure};
}
export function latestConfirmedRental(groups) {
    return groups.filter(group => group.type === 'interaction').map(group => ({...group,
        summary: summarizeRental(group.events, group.rentalRecord)}))
        .filter(group => group.summary.physical.confirmed)
        .sort((a, b) => activityMillis(b.summary.rentedAt) - activityMillis(a.summary.rentedAt) || b.occurredAt - a.occurredAt)[0] || null;
}
export const formatActivityMoney = (amount, currency) => {
    if (amount === null || !currency) return 'Pending';
    try {return new Intl.NumberFormat(undefined, {style: 'currency', currency}).format(amount / 100);} catch {return 'Pending';}
};
export function rentalEventLabel(event, record) {
    if (event.type === 'rental_paid' && (String(record?.gatewayoptions).toUpperCase() === 'FULLPRICE' || record?.initialAuthorizationOnly)) return 'Card hold authorized';
    if (event.type === 'payment_authorized') return 'Card hold authorized';
    if (state(event) === 'dispensing') return 'Preparing charger release';
    if (state(event) === 'diagnostic_recovered') return 'Previous failure details received';
    return event.summary || event.type;
}
