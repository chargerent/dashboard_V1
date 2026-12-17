import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {pricingStructureExample} from '../src/utils/kioskPricingExamples.js';
import {calculateRateArray} from '../src/utils/kioskPricing.js';
const {returnCharge} = createRequire(import.meta.url)('../functions/ctf7Rental.js');
const pricing = {authamount: 2, dailyprice: 5, buyprice: 30, leaseamount: 100, initialperiod: 3, overdue: 4, taxrate: 7, symbol: '$', currency: 'US'};
test('hourly dashboard examples and billing use the same tiers and explain the independent mobile hold',()=>{
 const p={...pricing,text:'PURCHASE - HOURLY',hourlyprice:3,buyprice:35,authamount:1,taxrate:0};
 const example=pricingStructureExample(p,p.text,{gatewayoptions:'FULLPRICE'},{authorizationSource:'dashboard_authamount'});
 assert.deepEqual(example.returns.map(r=>r.total),[3,6,35]);
 assert.match(example.paymentHelp,/\$1\.00 temporary card hold/);
 const snapshot={...p,rate:calculateRateArray(p)};
 for(const r of example.returns)assert.equal(r.total,returnCharge(snapshot,r.hours*3600000).totalCharged);
});
const expected = {
  'PURCHASE - SIMPLE DAILY': [5.35, 10.7, 16.05],
  'PURCHASE - MIXED DAILY': [2.14, 5.35, 10.7],
  'PURCHASE SIMPLE 24 HRS': [5.35, 5.35, 32.1],
  'PURCHASE - MIXED DAY': [2.14, 5.35, 32.1],
  'LEASE - SIMPLE DAILY': [0, 5.35, 10.7],
  'LEASE - MIXED DAILY': [0, 5.35, 10.7],
  'EVENT - SIMPLE': [0, 5.35, 10.7],
  'EVENT - COMP': [0, 0, 0],
};

test('each structure gives its actual return-charge examples, including tax', () => {
  for (const [text, totals] of Object.entries(expected)) {
    const example = pricingStructureExample(pricing, text);
    assert.deepEqual(example.returns.map(item => item.total), totals, text);
    assert.equal(example.validRates, true);
  }
  assert.match(pricingStructureExample(pricing, 'EVENT - SIMPLE').rules.join(' '), /first 24h free/);
});

test('preview amounts agree with V2 billing at boundaries, short overdue periods and fractional tax', () => {
  for (const text of Object.keys(expected)) for (const overdue of [1, 2, 7]) for (const initialperiod of [1, 12]) {
    const input = {...pricing, text, overdue, initialperiod, dailyprice: 3.57, taxrate: 8.875};
    const snapshot = {...input, rate: calculateRateArray(input)};
    const example = pricingStructureExample(input, text);
    for (const item of example.returns) {
      const billed = text === 'EVENT - COMP' ? 0 : returnCharge(snapshot, item.hours * 3600000).totalCharged;
      assert.equal(item.total, billed, `${text}, ${overdue} days, ${initialperiod} initial hours, return ${item.hours}h`);
    }
  }
});

test('Auth Amount and Initial Period affect mixed structures without changing fixed 24h structures', () => {
  const updated = {...pricing, authamount: 4, initialperiod: 13};
  const original = pricingStructureExample(pricing, 'PURCHASE - MIXED DAILY');
  const mixed = pricingStructureExample(updated, 'PURCHASE - MIXED DAILY');
  assert.equal(original.returns[1].total, 5.35);
  assert.equal(mixed.returns[1].total, 4.28);
  assert.deepEqual(pricingStructureExample(updated, 'PURCHASE - SIMPLE DAILY').returns, pricingStructureExample(pricing, 'PURCHASE - SIMPLE DAILY').returns);
  assert.match(mixed.fields.initialperiod, /13h.*\$4\.00/);
});

test('Buy Price replaces the final tier, and Overdue changes the cutoff rather than extending one-day plans', () => {
  const single = pricingStructureExample({...pricing, buyprice: 60, overdue: 10}, 'PURCHASE SIMPLE 24 HRS');
  assert.equal(single.returns[2].total, 64.2);
  assert.match(single.fields.overdue, /10 days = 240h/);
  assert.match(single.fields.overdue, /does not extend/);
  const daily = pricingStructureExample({...pricing, overdue: 1}, 'PURCHASE - SIMPLE DAILY');
  assert.equal(daily.returns[2].total, 32.1);
});

test('every pricing variable is explained, and Lease Amount never changes a guest charge', () => {
  const original = pricingStructureExample(pricing, 'LEASE - SIMPLE DAILY');
  const updated = pricingStructureExample({...pricing, leaseamount: 250}, 'LEASE - SIMPLE DAILY');
  assert.deepEqual(Object.keys(updated.fields).sort(), Object.keys(pricing).filter(key => !['symbol', 'currency'].includes(key)).sort());
  assert.deepEqual(original.returns, updated.returns);
  assert.match(updated.fields.leaseamount, /\$250\.00.*reporting/);
  assert.match(updated.fields.taxrate, /\$5\.00.*7%.*\$0\.35.*\$5\.35/);
  assert.match(updated.fields.initialperiod, /does not change/);
});

test('payment examples distinguish full holds, initial collection and local Event initial holds', () => {
  assert.match(pricingStructureExample(pricing, 'PURCHASE - SIMPLE DAILY', {gatewayoptions: 'FULLPRICE'}).paymentHelp, /\$30\.00 temporary card hold/);
  assert.match(pricingStructureExample(pricing, 'PURCHASE - SIMPLE DAILY', {gatewayoptions: 'INITIALPRICE'}).paymentHelp, /\$2\.00 charged upfront/);
  assert.match(pricingStructureExample(pricing, 'EVENT - SIMPLE', {gatewayoptions: 'INITIALPRICE', checkoutExecution: 'local', billingOwner: 'local_station_v1'}).paymentHelp, /\$2\.00 as a temporary card hold/);
});

test('sample and invalid inputs do not mutate saved configuration or invent valid tiers', () => {
  const input = Object.freeze({dailyprice: 0, currency: 'EUR', authamount: ''});
  const example = pricingStructureExample(input, 'PURCHASE - MIXED DAILY');
  assert.equal(example.sampleFields.includes('dailyprice'), false);
  assert.equal(example.sampleFields.includes('authamount'), true);
  assert.match(example.rules[0], /€2\.00/);
  assert.equal(input.authamount, '');
  const invalid = pricingStructureExample({...pricing, initialperiod: 48}, 'PURCHASE - MIXED DAILY');
  assert.equal(invalid.validRates, false);
  assert.ok(invalid.returns.every(item => item.display === 'Check tier settings'));
});
