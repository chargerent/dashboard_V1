import assert from 'node:assert/strict';
import test from 'node:test';
import {buildRentalProcessLog, countRentalLogErrors, safeToDate} from '../src/utils/rentalProcessLog.js';
import {normalizeRentalLog} from '../src/utils/rentalLogNormalization.js';
import {rentalHasLogError} from '../src/utils/rentalQueryFilters.js';
import {translations} from '../src/utils/translations.js';
import {rentalLogSamples} from '../tests/fixtures/rental-log-samples.js';
const t = key => translations.en[key] || key;
const entries = rental => buildRentalProcessLog(rental, t);
const dispenses = rental => entries(rental).filter(e => /Charger dispensed/.test(e.title));

for (const name of ['Besiter local', 'Lita local', 'Payter legacy', 'Stripe backend', 'CTF7', 'UID', 'Apollo']) {
    test(`${name}: one successful dispense with a consistent location and no false errors`, () => {
        const rental = rentalLogSamples[name], log = entries(rental);
        assert.equal(dispenses(rental).length, 1);
        assert.equal(dispenses(rental)[0].status, 'success');
        assert.equal(rentalHasLogError(rental), false);
        assert.equal(log.filter(e => e.title === t('rental_returned')).length, 1);
        assert.equal(log[0].title, t('rental_created'));
        const dated = log.filter(e => e.sortTime != null).map(e => e.sortTime);
        assert.deepEqual(dated, [...dated].sort((a, b) => a - b));
    });
}

test('local board coordinates are displayed separately from the mapped dashboard slot', () => {
    const success = dispenses(rentalLogSamples['Besiter local'])[0];
    assert.ok(success.details.includes('S: 12'));
    assert.ok(success.details.includes('Board: 3'));
    assert.ok(success.details.includes('Board slot: 4'));
    assert.ok(success.details.includes('M: module-a'));
    assert.ok(success.details.includes(`${t('charger_sn')}: BANK123`));
    assert.equal(success.sortTime, Date.parse(rentalLogSamples['Besiter local'].rentalTime));
});

test('an unmapped failed local attempt retains board coordinates without guessing a global slot', () => {
    const log = entries({status: 'vend_failed', vendAttempts: [{status: 'failed', board: 3, slot: 4, chargerId: 'OTHER'}]});
    const attempt = log.find(e => e.title.startsWith('Attempt 1'));
    assert.ok(attempt.details.includes('Board: 3'));
    assert.ok(attempt.details.includes('Board slot: 4'));
    assert.equal(attempt.details.some(d => d.startsWith('S:')), false);
});

test('an explicit hardware failure overrides a generic succeeded label', () => {
    assert.equal(rentalHasLogError({vendAttempts: [{status: 'succeeded', exitStatus: 0}]}), true);
});

test('queued and unknown attempts do not invent a failed dispense', () => {
    assert.equal(rentalHasLogError(rentalLogSamples.Pending), false);
    assert.equal(entries(rentalLogSamples.Pending).find(e => e.title.startsWith('Attempt 1')).status, 'pending');
    assert.equal(rentalHasLogError({status: 'pending', vendAttempts: [{}]}), false);
});

test('a retry keeps the motor warning and the later success without claiming that the earlier charger dispensed', () => {
    const log = entries(rentalLogSamples['Retry recovered']);
    assert.equal(countRentalLogErrors(rentalLogSamples['Retry recovered'], log), 0);
    assert.equal(log.filter(e => e.status === 'warning').length, 1);
    assert.equal(log.filter(e => e.title === 'Dispense confirmed after motor error').length, 0);
    assert.equal(dispenses(rentalLogSamples['Retry recovered']).length, 1);
});

test('real failed attempts remain errors and the final summary does not double count them', () => {
    assert.equal(rentalHasLogError(rentalLogSamples['Vend failed']), true);
    assert.equal(countRentalLogErrors(rentalLogSamples['Vend failed']), 1);
});

test('underscore, hyphen and nested audit events deduplicate without discarding hardware diagnostics', () => {
    const rental = {...rentalLogSamples['Stripe backend'], processLog: [
        {event: 'charger-dispensed', timestamp: '2026-10-15T10:00:00.000Z', status: 'success'},
    ]};
    rental.rentalEvents = [...rental.rentalEvents, {eventtype: 'audit', processLog: [...rental.processLog]}];
    const success = dispenses(rental);
    assert.equal(success.length, 1);
    assert.ok(success[0].details.includes('Exit: 1'));
    assert.ok(success[0].details.includes('Solenoid: 2'));
});

test('Payter physical result and audit projection describe one dispense with its original attempt number', () => {
    const rental = rentalLogSamples['Payter duplicated audit'];
    const before = structuredClone(rental);
    for (const vendAttempts of [rental.vendAttempts, [...rental.vendAttempts].reverse()]) {
        const record = {...rental, vendAttempts};
        const normalized = normalizeRentalLog(record);
        assert.equal(normalized.vendAttempts.length, 1);
        assert.equal(normalized.vendAttempts[0].attemptNumber, 1);
        const successes = dispenses(record);
        assert.equal(successes.length, 1);
        assert.equal(successes[0].title, 'Attempt 1: Charger dispensed');
        assert.ok(successes[0].details.includes('Exit: 1'));
        assert.equal(successes[0].sortTime, Date.parse(rental.rentalTime));
        assert.equal(rentalHasLogError(record), false);
    }
    assert.deepEqual(rental, before);
});

test('separate dispense commands, locations and recorded times remain separate attempts', () => {
    const [physical, audit] = rentalLogSamples['Payter duplicated audit'].vendAttempts;
    const differentReceipts = [
        {...audit, respondedAt: '2026-10-15T10:00:01.000Z'},
        {...audit, requestedSn: 'OTHER_BANK'},
        {...audit, requestedSlotid: 13},
        {...audit, moduleid: 'module-b'},
        {...audit, stationid: 'OTHER'},
        {...audit, requestId: 'command-2'},
    ];
    for (const second of differentReceipts) {
        const first = {...physical, stationid: 'SAMPLE', requestId: 'command-1'};
        assert.equal(normalizeRentalLog({vendAttempts: [first, second]}).vendAttempts.length, 2);
    }
    const secondPhysical = {...physical, attemptNumber: 2};
    assert.equal(normalizeRentalLog({vendAttempts: [physical, secondPhysical]}).vendAttempts.length, 2);
});

test('inferred timestamps cannot collapse attempts that have no recorded response time', () => {
    const rental = structuredClone(rentalLogSamples['Payter duplicated audit']);
    delete rental.vendAttempts[0].at;
    delete rental.vendAttempts[1].respondedAt;
    assert.equal(normalizeRentalLog(rental).vendAttempts.length, 2);
});

test('a later audit for the same charger links to its actual command rather than the first attempt', () => {
    const rental = structuredClone(rentalLogSamples['Payter duplicated audit']);
    const later = '2026-10-15T10:00:02.000Z';
    rental.vendAttempts[1].respondedAt = later;
    rental.vendAttempts[0].requestId = 'first-command';
    rental.vendAttempts[1].requestId = 'second-command';
    rental.rentalEvents[0].occurredat = later;
    const successes = dispenses(rental);
    assert.equal(successes.length, 2);
    assert.deepEqual(successes.map(e => [e.title, e.sortTime]), [
        ['Attempt 1: Charger dispensed', Date.parse(rental.rentalTime)],
        ['Attempt 2: Charger dispensed', Date.parse(later)],
    ]);
});

test('time wins over phase so a retry request stays after its preceding failure', () => {
    const rental = {rentalTime: '2026-10-15T09:00:00Z', processLog: [
        {event: 'vend_command_queued', timestamp: '2026-10-15T09:00:05Z', attemptNumber: 2},
        {event: 'motor_error_detected', timestamp: '2026-10-15T09:00:03Z', attemptNumber: 1},
    ]};
    const log = entries(rental);
    assert.ok(log.findIndex(e => /Motor error/.test(e.title)) < log.findIndex(e => /command queued/.test(e.title)));
});

test('missing timestamps stay missing and Firestore timestamp variants retain milliseconds', () => {
    assert.equal(safeToDate({seconds: 100, nanoseconds: 125000000}).getTime(), 100125);
    assert.equal(safeToDate({_seconds: 100, _nanoseconds: 125000000}).getTime(), 100125);
    assert.equal(safeToDate({toDate: () => new Date(100125)}).getTime(), 100125);
    assert.equal(safeToDate({toDate: () => {throw new Error('bad');}}), null);
    assert.equal(safeToDate('invalid'), null);
    const log = entries({lastUpdate: '2026-10-15T12:00:00Z', processLog: [{event: 'diagnostic'}]});
    assert.equal(log.find(e => e.title === 'Diagnostic').displayTime, '');
    const untimedSuccess = entries({rentalTime: '2026-10-15T09:00:00Z', chargerid: 'BANK123',
        vendAttempts: [{status: 'succeeded', chargerId: 'BANK123', requestedAt: '2026-10-15T09:00:00Z'}]});
    assert.equal(untimedSuccess.find(e => e.title.startsWith('Attempt 1')).displayTime, '');
});

test('an audit return without its own timestamp uses the recorded return time once', () => {
    const rental = {...rentalLogSamples['Payter legacy'], rentalEvents: [{eventtype: 'rental_returned'}]};
    const returns = entries(rental).filter(e => e.title === t('rental_returned'));
    assert.equal(returns.length, 1);
    assert.equal(returns[0].sortTime, Date.parse(rental.returnTime));
});

test('a released authorization records the final charge and released amount after return', () => {
    const log = entries(rentalLogSamples['Besiter local']);
    const payment = log.find(e => e.title === t('payment_released'));
    assert.equal(payment.status, 'success');
    assert.ok(payment.details.includes('Final charge: $0.00'));
    assert.ok(payment.details.includes('Released: $55.00'));
    assert.ok(log.indexOf(payment) > log.findIndex(e => e.title === t('rental_returned')));
});

test('refunds and declined attempts each show one outcome', () => {
    assert.equal(entries(rentalLogSamples.Refunded).filter(e => e.title === t('refund_recorded')).length, 1);
    assert.equal(entries(rentalLogSamples.Declined).filter(e => e.title === t('payment_declined')).length, 1);
    assert.equal(rentalHasLogError(rentalLogSamples.Declined), false);
});

test('YYZ Stripe purchases show one causal timeline with the real capture and refund times', () => {
    const rental = {
        status: 'purchased', gateway: 'STRIPE', rentalLocation: 'YYZ',
        pricingAtStart: {kioskmode: 'LEASE', currency: 'CAN'}, symbol: '$',
        rentalTime: '2026-10-25T18:14:48.485Z', overdueTime: '2026-10-26T18:14:48.485Z',
        paymentCapturedAt: '2026-10-26T18:15:05.000Z',
        refundDate: '2026-11-03T23:24:40.380Z', refundStatus: 'refunded',
        stripeFinancials: {capturedCents: 3500, refundedCents: 3500},
        paymentSettlement: {settledAt: '2026-10-28T00:25:56.704Z'},
        chargerid: 40849801, rentalModuleid: '867652077262624', rentalSlotid: 2,
        processLog: [
            {event: 'vend_requested', timestamp: '2026-10-25T18:14:48.485Z'},
            {event: 'reservation_created', timestamp: '2026-10-25T18:14:48.574Z'},
            {event: 'vend_command_queued', timestamp: '2026-10-25T18:14:48.649Z'},
            {event: 'vend_succeeded', timestamp: '2026-10-25T18:14:54.317Z'},
            {event: 'purchase-verification-held', timestamp: '2026-10-26T18:19:24.261Z'},
        ],
    };
    const log = entries(rental);
    assert.deepEqual(log.map(e => e.title), [
        t('rental_created'), t('charger_dispensed'), t('return_deadline_passed'),
        t('payment_captured'), t('refund_recorded'),
    ]);
    assert.equal(log[1].sortTime, Date.parse('2026-10-25T18:14:54.317Z'));
    assert.equal(log[3].sortTime, Date.parse(rental.paymentCapturedAt));
    assert.equal(log[4].sortTime, Date.parse(rental.refundDate));
    assert.ok(log[2].details.includes(t('no_return_recorded_by_deadline')));
    assert.ok(log[4].details.includes('Amount: $35.00'));
    assert.equal(countRentalLogErrors(rental, log), 0);

    const unknownCaptureTime = entries({...rental, paymentCapturedAt: undefined});
    assert.equal(unknownCaptureTime[3].displayTime, '');
    assert.equal(unknownCaptureTime[3].sortTime, null);
    const returnedLate = entries({...rental, returnTime: '2026-10-27T19:00:00Z', returnStationid: 'CA8001'});
    assert.equal(returnedLate[4].title, t('rental_returned'));
    assert.ok(returnedLate[4].details.includes('Station: CA8001'));
    const withVendError = entries({...rental, processLog: [
        ...rental.processLog, {event: 'motor_error_detected', timestamp: '2026-10-25T18:14:52Z'},
    ]});
    assert.ok(withVendError.some(e => /Motor error/.test(e.title)));
});

test('payment failures remain visible after a successful rental and pending settlement is a warning', () => {
    const rental = {...rentalLogSamples['Besiter local'], localSettlement: {state: 'payment_failed', reason: 'Card declined after forwarding'}};
    assert.equal(rentalHasLogError(rental), true);
    assert.equal(entries(rental).filter(e => e.status === 'error').length, 1);
    rental.localSettlement = {state: 'verification_pending'};
    assert.equal(rentalHasLogError(rental), false);
    assert.ok(entries(rental).some(e => e.status === 'warning'));
});

test('Apollo queued actions do not hide an unconfirmed or failed result', () => {
    const rental = {gateway: 'APOLLO', cpsCancelStatusCode: 500, processLog: [{event: 'apollo-payment-action-queued', status: 'queued'}]};
    assert.equal(rentalHasLogError(rental), true);
    assert.equal(rentalHasLogError({...rental, cpsCancelStatusCode: 202}), false);
    assert.ok(entries({...rental, cpsCancelStatusCode: 202}).some(e => e.status === 'warning'));
});

test('malformed historical arrays do not crash the log or change the source record', () => {
    for (const rental of [null, {}, {processLog: [null, 'bad', 2], vendAttempts: [null, 'bad'], rentalEvents: [null]}]) {
        assert.doesNotThrow(() => entries(rental));
        assert.equal(rentalHasLogError(rental), false);
    }
    const original = structuredClone(rentalLogSamples['Besiter local']);
    normalizeRentalLog(original); entries(original);
    assert.deepEqual(original, rentalLogSamples['Besiter local']);
});

test('the error filter matches the rendered badge for every schema, including audit-only errors', () => {
    for (const rental of [...Object.values(rentalLogSamples), {rentalEvents: [{eventtype: 'payment_failed', status: 'error'}]}]) {
        const log = entries(rental);
        assert.equal(rentalHasLogError(rental), countRentalLogErrors(rental, log) > 0);
    }
});
