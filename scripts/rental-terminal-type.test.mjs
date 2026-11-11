import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveRentalTerminalType} from '../src/utils/rentalTerminalType.js';

test('terminal labels normalize rental gateways and fall back to station hardware', () => {
    for (const gateway of ['P68', 'PAYTERP68', 'payter']) assert.equal(resolveRentalTerminalType({gateway}), 'P68');
    for (const gateway of ['APO', 'APOLLO', 'APRIVA', 'PAYGASUS']) assert.equal(resolveRentalTerminalType({gateway}), 'Apollo');
    assert.equal(resolveRentalTerminalType({gateway: 'STRIPE'}, 'PAYTERP68'), 'Stripe');
    assert.equal(resolveRentalTerminalType({}, 'PAYTERP68'), 'P68');
    assert.equal(resolveRentalTerminalType({paymentGateway: 'APOLLO'}), 'Apollo');
    assert.equal(resolveRentalTerminalType({}, ''), '');
});
