import { normalizeText } from './text.js';

export const rentalGuestIdentity = (rental = {}) => {
    const isPhone = rental.checkoutMethod === 'phone' || Boolean(rental.phoneVerificationId);
    return {
        isPhone,
        labelKey: isPhone ? 'rental_phone' : 'card',
        value: String(isPhone ? rental.guestPhone || rental.guestPhoneMasked || '' : rental.card_last4 || '').trim(),
    };
};

export const rentalPhoneSearchValue = value => {
    const phone = String(value || '').trim().replace(/[\s().-]/g, '');
    return /^\+?[1-9]\d{7,14}$/.test(phone) ? (phone.startsWith('+') ? phone : `+${phone}`) : '';
};

const SUCCESSFUL_REFUND_STATUSES = new Set(['approved', 'refunded', 'cancelled', 'partially-refunded']);
const PENDING_REFUND_STATUSES = new Set([
    'pending',
    'cancel-pending',
    'processing',
    'reconciling',
    'requires-action',
    'needs-review',
    'queued',
]);
const FAILED_REFUND_STATUSES = new Set([
    'refund-failed',
    'failed',
    'error',
    'rejected',
    'canceled',
    'cancel-failed',
]);
const REFUND_STATUS_ALIASES = new Map([
    ['success', 'refunded'],
    ['succeeded', 'refunded'],
    ['partially-succeeded', 'partially-refunded'],
    ['partial', 'partially-refunded'],
    ['failed', 'refund-failed'],
    ['error', 'refund-failed'],
    ['rejected', 'refund-failed'],
]);
const RENTAL_REFUND_IDENTIFIER_FIELDS = [
    'documentId',
    'id',
    'orderid',
    'orderId',
    'rawid',
    'transactionid',
    'transactionId',
    'paymentSessionId',
    'paymentAttemptId',
    'paymentIntentId',
    'paymentintentid',
    'EMV_Transaction_ID',
    'refundTransactionid',
    'aprivaHostTransactionId',
];
const CONFIRMATION_REFUND_IDENTIFIER_FIELDS = [
    'rentalId',
    'rental_id',
    'documentId',
    'orderid',
    'orderId',
    'rawid',
    'transactionid',
    'transactionId',
    'paymentSessionId',
    'paymentAttemptId',
    'paymentIntentId',
    'paymentintentid',
    'EMV_Transaction_ID',
    'hostTransactionId',
    'host_transaction_id',
];

const toValidIsoTimestamp = (value) => {
    if (!value) return '';

    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? '' : parsed.toISOString();
};

const toFiniteNumber = (value) => {
    if (value === null || value === undefined || value === '') return null;

    const numericValue = Number(value);
    return Number.isFinite(numericValue) ? numericValue : null;
};

export const normalizeRefundStatus = (status) => {
    const normalized = normalizeText(status).replaceAll('_', '-');
    return REFUND_STATUS_ALIASES.get(normalized) || normalized;
};

export const resolveRefundConfirmationStatus = (confirmation = {}) => normalizeRefundStatus(
    confirmation.refund_status ??
    confirmation.refundStatus ??
    confirmation.refund?.status ??
    confirmation.stripeRefund?.state ??
    confirmation.status ??
    confirmation.state
);

export const resolveRentalRefundStatus = (rental = {}) => {
    const explicitStatus = normalizeRefundStatus(
        rental.refundStatus ?? rental.refund_status ?? rental.stripeRefund?.state
    );
    if (explicitStatus) return explicitStatus;

    const refundedAmount = Number(
        rental.totalRefundedCents ??
        rental.stripeRefund?.refundedCents ??
        (rental.totalRefunded != null ? Number(rental.totalRefunded) * 100 : null)
    );
    const capturedAmount = Number(
        rental.totalCapturedCents ??
        rental.stripeRefund?.capturedCents ??
        (rental.totalCaptured != null ? Number(rental.totalCaptured) * 100 : null)
    );
    if (Number.isFinite(refundedAmount) && refundedAmount > 0) {
        return Number.isFinite(capturedAmount) && capturedAmount > 0 && refundedAmount < capturedAmount
            ? 'partially-refunded'
            : 'refunded';
    }
    return rental.refundCompleted === true ? 'refunded' : '';
};

export const getRentalChargeAmount = (rental) => (
    toFiniteNumber(rental?.totalCharged ?? rental?.buyprice) ?? 0
);

export const formatRentalChargeAmount = (rental) => (
    `${rental?.symbol || ''}${getRentalChargeAmount(rental).toFixed(2)}`
);

export const isSuccessfulRefundStatus = (status) => (
    SUCCESSFUL_REFUND_STATUSES.has(normalizeRefundStatus(status))
);

export const isPendingRefundStatus = (status) => (
    PENDING_REFUND_STATUSES.has(normalizeRefundStatus(status))
);

export const isFailedRefundStatus = (status) => (
    FAILED_REFUND_STATUSES.has(normalizeRefundStatus(status))
);

export const isRecognizedRefundStatus = (status) => (
    isSuccessfulRefundStatus(status) ||
    isPendingRefundStatus(status) ||
    isFailedRefundStatus(status)
);

export const hasRefundRequest = (rental) => (
    resolveRentalRefundStatus(rental) !== '' ||
    normalizeText(rental?.status) === 'refunded'
);

export const isRefundedRental = (rental) => (
    isSuccessfulRefundStatus(resolveRentalRefundStatus(rental)) ||
    normalizeText(rental?.status) === 'refunded'
);

export const isReturnedRentalStatus = (status) => {
    const normalizedStatus = normalizeText(status);
    return normalizedStatus === 'returned' || normalizedStatus === 'refunded';
};

// A purchase is a payment outcome; a later physical return does not undo it.
// Backfilled and newly settled rentals carry this explicit, processor-verified
// fact so a daily rental fee alone cannot be mistaken for a purchase.
export const isReturnedAfterPurchaseCutoff = (rental) => (
    Boolean(rental?.returnTime) &&
    rental?.returnedAfterPurchaseCutoff === true &&
    rental?.purchaseCharge?.state === 'captured'
);

export const rentalCardStatus = (rental) => (
    isReturnedAfterPurchaseCutoff(rental) ? 'purchased' : normalizeText(rental?.status)
);

export const rentalMatchesRefundConfirmation = (rental, confirmation) => {
    const rentalIdentifiers = new Set(
        RENTAL_REFUND_IDENTIFIER_FIELDS
            .map(field => normalizeText(rental?.[field]))
            .filter(Boolean)
    );
    if (rentalIdentifiers.size === 0) return false;

    return CONFIRMATION_REFUND_IDENTIFIER_FIELDS.some(field => {
        const identifier = normalizeText(confirmation?.[field]);
        return identifier !== '' && rentalIdentifiers.has(identifier);
    });
};

export const replaceLoadedRentalDocument = (rentals, refreshedRental) => {
    const documentId = String(refreshedRental?.documentId || '').trim();
    if (!documentId || !Array.isArray(rentals)) return rentals;

    return rentals.map(rental => (
        String(rental?.documentId || '').trim() === documentId
            ? refreshedRental
            : rental
    ));
};

export const applyRefundConfirmationToRental = (rental, confirmation) => {
    const refundStatus = resolveRefundConfirmationStatus(confirmation);
    if (!refundStatus) return rental;

    const refundDate = toValidIsoTimestamp(confirmation?.refund_date || confirmation?.time) || new Date().toISOString();

    return {
        ...rental,
        refundStatus,
        refundAmount: confirmation?.refund_amount ??
            confirmation?.refundAmount ??
            confirmation?.amount ??
            (Number.isFinite(Number(confirmation?.totalRefundedCents))
                ? Number(confirmation.totalRefundedCents) / 100
                : rental?.refundAmount),
        refundDate,
        ...(confirmation?.refundProvider ? { refundProvider: confirmation.refundProvider } : {}),
    };
};

export const applyRefundConfirmationToRentals = (rentals, confirmation) => {
    if (!Array.isArray(rentals)) return rentals;
    let updated = false;
    const nextRentals = rentals.map(rental => {
        if (!rentalMatchesRefundConfirmation(rental, confirmation)) return rental;
        updated = true;
        return applyRefundConfirmationToRental(rental, confirmation);
    });
    return updated ? nextRentals : rentals;
};
