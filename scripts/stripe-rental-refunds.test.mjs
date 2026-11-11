import assert from 'node:assert/strict';
import test from 'node:test';
import {isStripeRental, canRefundStripeRental, canOpenStripeRefund, refundAmountCents} from '../src/utils/stripeRentalRefunds.js';
test('Stripe detection includes historical QR records without a gateway and native M2 records', () => {
    assert.equal(isStripeRental({orderid: 'pi_QR'}), true);
    assert.equal(isStripeRental({gateway: 'STRIPE', paymentIntentId: 'pi_M2'}), true);
    assert.equal(isStripeRental({gateway: 'P68', orderid: 'legacy-payter'}), false);
});
test('refund access is explicit and independent of hardware eject permission', () => {
    assert.equal(canRefundStripeRental({role: 'admin'}), true);
    assert.equal(canRefundStripeRental({features: {rentals: true}, commands: {refund: true}}), true);
    assert.equal(canRefundStripeRental({features: {rentals: true}, commands: {eject: true}}), false);
    assert.equal(canOpenStripeRefund({status: 'returned'}), true);
    assert.equal(canOpenStripeRefund({status: 'rented'}), false);
});
test('currency input converts exact cents and rejects exponents, negatives and fractional cents', () => {
    for (const [input, value] of [['1', 100], ['1.1', 110], ['1.01', 101], ['0.01', 1], [' 2.00 ', 200]]) assert.equal(refundAmountCents(input), value);
    for (const input of ['', '0', '-1', '1e3', '1.001', 'Infinity', 'NaN', '1,00', '9007199254740991']) assert.equal(refundAmountCents(input), null);
});
