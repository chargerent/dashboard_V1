/* eslint-env node */
const test = require('node:test');
const assert = require('node:assert/strict');
const {resolveKioskOffer} = require('./kioskTerminal');
const {returnCharge} = require('./ctf7Rental');

test('both saved 24-hour purchase plan labels preserve the same offer and settlement', () => {
  const installation = {stationId:'FR8009',stripeMode:'test',stripeAccountCountry:'FR'};
  const pricing = {currency:'EUR',kioskmode:'PURCHASE',initialperiod:24,authamount:5,dailyprice:5,
    buyprice:35,overdue:2,taxrate:0,rate:[{time:1440,price:5},{time:2880,price:10}]};
  for (const gatewayoptions of ['INITIALPRICE','FULLPRICE']) {
    const offer = text => resolveKioskOffer(installation,{hardware:{gatewayoptions},pricing:{...pricing,text}});
    const original = offer('PURCHASE SIMPLE 24 HRS'), saved = offer('PURCHASE - SIMPLE 24 HRS');
    assert.equal(saved.planCode,'PURCHASE_SIMPLE_24_HRS');
    assert.equal(saved.currency,original.currency);
    assert.equal(saved.gatewayOption,original.gatewayOption);
    assert.equal(saved.paymentAmountCents,original.paymentAmountCents);
    assert.deepEqual(saved.pricingLines,original.pricingLines);
    for (const minutes of [1,1439,1440,1441,2880,2881])
      assert.deepEqual(returnCharge(saved.pricingSnapshot,minutes*60000),returnCharge(original.pricingSnapshot,minutes*60000));
  }
});
