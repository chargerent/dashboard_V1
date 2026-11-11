export const isStripeRental = rental => (
    ['STRIPE', 'STRIPETERMINAL'].includes(String(rental?.gateway || '').trim().toUpperCase()) ||
    [rental?.paymentIntentId, rental?.paymentintentid, rental?.transactionid, rental?.transactionId, rental?.orderid, rental?.rawid]
        .some(value => typeof value === 'string' && /^pi_[A-Za-z0-9_]+$/.test(value))
);

export const canRefundStripeRental = user => (
    user?.role === 'admin' || user?.isAdmin === true || user?.username === 'chargerent' ||
    user?.features?.rentals === true && user?.commands?.refund === true
);

export const canOpenStripeRefund = rental => (
    ['returned', 'purchased', 'refunded'].includes(String(rental?.status || '').trim().toLowerCase()) &&
    !(rental?.stripeRefund?.remainingCents === 0 && rental?.stripeRefund?.state === 'succeeded')
);

export const refundAmountCents = value => {
    const input = String(value).trim();
    if (!/^\d+(?:\.\d{1,2})?$/.test(input)) return null;
    const [whole, fraction = ''] = input.split('.');
    const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
    return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
};

export const refundOperationDone = state => ['succeeded', 'failed', 'partially_succeeded'].includes(state);
