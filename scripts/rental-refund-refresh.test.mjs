import assert from 'node:assert/strict';
import test from 'node:test';

import {
    applyRefundConfirmationToRental,
    applyRefundConfirmationToRentals,
    isFailedRefundStatus,
    isPendingRefundStatus,
    isSuccessfulRefundStatus,
    rentalMatchesRefundConfirmation,
    replaceLoadedRentalDocument,
    resolveRefundConfirmationStatus,
    resolveRentalRefundStatus,
} from '../src/utils/rentals.js';

test('refund confirmation identifies the loaded rental by order id', () => {
    assert.equal(
        rentalMatchesRefundConfirmation(
            { documentId: 'a30b603c-617b', orderid: 'a30b603c-617b' },
            { action: 'refund', orderId: 'a30b603c-617b', status: 'refunded' }
        ),
        true
    );
});

test('refund confirmation matches processor identifiers across legacy and Stripe shapes', () => {
    assert.equal(
        rentalMatchesRefundConfirmation(
            { documentId: 'rental-document', rawid: 'gateway-transaction' },
            { action: 'refund', rentalId: 'rental-document', state: 'succeeded' }
        ),
        true
    );
    assert.equal(
        rentalMatchesRefundConfirmation(
            { documentId: 'rental-document', rawid: 'gateway-transaction' },
            { action: 'refund', orderId: 'gateway-transaction', refund_status: 'refunded' }
        ),
        true
    );
    assert.equal(
        rentalMatchesRefundConfirmation(
            { documentId: 'rental-document', paymentIntentId: 'pi_123' },
            { action: 'refund', paymentIntentId: 'pi_123', refund_status: 'refunded' }
        ),
        true
    );
});

test('processor result states normalize to card refund statuses', () => {
    assert.equal(resolveRefundConfirmationStatus({ state: 'succeeded' }), 'refunded');
    assert.equal(resolveRefundConfirmationStatus({ state: 'partially_succeeded' }), 'partially-refunded');
    assert.equal(resolveRefundConfirmationStatus({ state: 'failed' }), 'refund-failed');
    assert.equal(resolveRefundConfirmationStatus({ state: 'reconciling' }), 'reconciling');
    assert.equal(isSuccessfulRefundStatus('partially_succeeded'), true);
    assert.equal(isFailedRefundStatus('failed'), true);
    assert.equal(isPendingRefundStatus('needs_review'), true);
});

test('refund confirmation updates the visible rental immediately without changing physical rental state', () => {
    const rental = {
        documentId: 'rental-document',
        status: 'rented',
        returnTime: null,
        orderid: 'gateway-transaction',
    };
    const otherRental = { documentId: 'other-rental', status: 'returned' };
    const [updated, unchanged] = applyRefundConfirmationToRentals(
        [rental, otherRental],
        {
            orderId: 'gateway-transaction',
            refund_status: 'refunded',
            refund_amount: 12.5,
            time: '2026-11-06T12:00:00.000Z',
        }
    );

    assert.notStrictEqual(updated, rental);
    assert.equal(updated.refundStatus, 'refunded');
    assert.equal(updated.refundAmount, 12.5);
    assert.equal(updated.status, 'rented');
    assert.equal(updated.returnTime, null);
    assert.strictEqual(unchanged, otherRental);
});

test('failed result is shown without inventing a successful refund or a return', () => {
    const rental = {
        documentId: 'rental-document',
        status: 'vend_failed',
        returnTime: null,
    };
    const updated = applyRefundConfirmationToRental(rental, {
        rentalId: 'rental-document',
        state: 'failed',
        time: '2026-11-06T12:00:00.000Z',
    });

    assert.equal(updated.refundStatus, 'refund-failed');
    assert.equal(updated.status, 'vend_failed');
    assert.equal(updated.returnTime, null);
});

test('persisted Stripe refund data resolves even when the top-level status is absent', () => {
    assert.equal(
        resolveRentalRefundStatus({ stripeRefund: { state: 'partially_succeeded' } }),
        'partially-refunded'
    );
    assert.equal(
        resolveRentalRefundStatus({ totalRefunded: 4, totalCaptured: 10 }),
        'partially-refunded'
    );
    assert.equal(
        resolveRentalRefundStatus({ totalRefunded: 10, totalCaptured: 10 }),
        'refunded'
    );
});

test('authoritative refresh replaces only the matching loaded rental', () => {
    const otherRental = {
        documentId: 'other-rental',
        status: 'returned',
    };
    const staleRental = {
        documentId: 'a30b603c-617b',
        status: 'pending',
    };
    const refreshedRental = {
        documentId: 'a30b603c-617b',
        status: 'returned',
        refundStatus: 'refunded',
        refundAmount: 'full',
    };

    const result = replaceLoadedRentalDocument(
        [otherRental, staleRental],
        refreshedRental
    );

    assert.strictEqual(result[0], otherRental);
    assert.deepEqual(result[1], refreshedRental);
});
