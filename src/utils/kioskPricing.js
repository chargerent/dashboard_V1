import {calculateRateArray} from '../../functions/kioskPricingRates.mjs';

export {calculateRateArray};

// Event Comp keeps Event Simple's presented prices and card authorization.
// The server's immutable plan code controls the zero-charge settlement.
export const eventCompPricing = (pricing = {}) => ({
    ...pricing,
    text: 'EVENT - COMP',
    kioskmode: 'LEASE',
    offline: false,
    phoneCheckout: false,
    cardCheckout: true,
    stripeOfflinePayments: false,
    rate: calculateRateArray({...pricing, text: 'EVENT - COMP'}),
});
