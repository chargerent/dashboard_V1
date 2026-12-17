import assert from 'node:assert/strict';
import test from 'node:test';
import {productForm, productPayload, productLine} from '../src/utils/accountingProducts.js';

const product = {id: 'product_CK48', sku: 'CK48', name: 'CK48 kiosk', kind: 'station', description: '48 capacity kiosk', oneTimeCents: null, monthlyLeaseCents: null, eventPriceCents: 300000, pricingNotes: '', active: true, version: 1};
test('event selections use one flat 1–7 day package without a duration selection', () => {
  assert.equal(productLine(product, 'event').unitPrice, '3000.00');
  assert.equal(productLine(product, 'event').description, '48 capacity kiosk\nEvent lease (1–7 days)');
  assert.equal(productLine(product, 'event').eventDays, null);
  assert.equal(productLine(product).unitPrice, '');
});
test('product forms preserve blank rates and intentional zeros through editing', () => {
  const payload = productPayload(productForm({...product, eventPriceCents: 0}));
  assert.equal(payload.monthlyLeaseCents, null);
  assert.equal(payload.eventPriceCents, 0);
  assert.equal(productPayload(productForm(product)).eventPriceCents, 300000);
  assert.equal(productPayload(productForm({...product, eventPriceCents: null})).eventPriceCents, null);
  assert.equal(Object.hasOwn(payload, 'eventPricesCents'), false);
});
